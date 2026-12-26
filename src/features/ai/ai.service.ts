import { Inject, Injectable } from "@nestjs/common";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { dmps, projects } from "@/database/schema/index.js";
import { DB } from "@/database/database.module.js";
import type { Db } from "@/features/projects/projects.repository.js";
import { ProjectsService } from "@/features/projects/projects.service.js";
import { ApiError, fieldInvalid } from "@/shared/http/error-envelope.js";
import { assertLive } from "@/features/dmps/archived.js";
import {
  analyzeProposalInputSchema,
  type AiQuota,
  type AiThreadEntry,
  type AiUsageReport,
} from "@/shared/contracts/ai.js";
import type { AiSseEvent } from "@/shared/contracts/envelope.js";
import type { AccessClaims } from "@/features/auth/jwt.js";
import { AiCompletion } from "./ai-completion.js";
import { PROPOSAL_MAX_CHARS, draftWritable, proposalDraftSchema } from "./proposal-draft.js";
import * as aiRepo from "./ai.repository.js";
import * as dmpsRepo from "@/features/dmps/dmps.repository.js";
import * as filesRepo from "@/features/files/files.repository.js";
import { idempotencyGate, quotaGate, quotaHint, requireIdempotencyKey } from "./ai.gates.js";
import { prompts } from "./prompts/prompts.js";

const updateEntrySchema = z.object({
  status: z.enum(["accepted", "rejected", "stale"]),
  stale_reason: z.string().optional(),
});

function toEntryResponse(row: aiRepo.EntryRow): AiThreadEntry {
  return {
    object: "ai_thread_entry",
    entry_id: row.entryId,
    project_id: row.projectId,
    kind: row.kind,
    content: row.content,
    token_count: row.tokenCount,
    decision: row.decision,
    hidden: row.hiddenAt !== null,
    created_at: row.createdAt.toISOString(),
  };
}

export interface StreamParams {
  claims: AccessClaims;
  body: unknown;
  idempotencyKey: string;
  signal?: AbortSignal;
  sink: (event: AiSseEvent) => void | Promise<void>;
}

export interface StreamResult {
  events: AiSseEvent[];
  usage: AiUsageReport | null;
  dmpId: string | null;
}

@Injectable()
export class AiService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AiCompletion) private readonly completion: AiCompletion,
    @Inject(ProjectsService) private readonly projectsService: ProjectsService,
  ) {}

  async quota(claims: AccessClaims): Promise<AiQuota> {
    const q = await aiRepo.getQuota(this.db, claims.sub);
    return {
      object: "ai_quota",
      limit: q.limit,
      used: q.used,
      remaining: q.limit === 0 ? Number.MAX_SAFE_INTEGER : q.limit - q.used,
      resets_at: q.resetsAt.toISOString(),
    };
  }

  async analyze(params: StreamParams): Promise<StreamResult> {
    const { claims } = params;
    const idempotencyKey = requireIdempotencyKey(params.idempotencyKey);
    const parsed = analyzeProposalInputSchema.safeParse(params.body);
    if (!parsed.success) throw fieldInvalid(parsed.error);
    const input = parsed.data;

    const { idem, snapshot } = await idempotencyGate(this.db, claims, idempotencyKey, "analyze-proposal");
    if (snapshot !== null) {
      for (const event of snapshot) await params.sink(event);
      return { events: snapshot, usage: null, dmpId: doneDmpId(snapshot) };
    }

    await this.projectsService.assertVisible(claims, input.project_id);
    const file = (await filesRepo.findById(this.db, input.file_id)).at(0);
    if (file === undefined || file.projectId !== input.project_id || file.purpose !== "proposal") {
      throw new ApiError(404, "file_not_found", "No such proposal file on the project");
    }
    const chunks = await filesRepo.chunksOfFile(this.db, input.file_id);
    if (chunks.length === 0) {
      throw new ApiError(422, "proposal_unreadable", "อ่านเอกสาร proposal ไม่ได้ (ไม่มีข้อความที่ extract ได้) — ไม่มีแผนถูกสร้าง");
    }
    const context = chunks.map((c, i) => `## ส่วนที่ ${String(i + 1)}: ${c.headingPath ?? ""}\n${c.content}`).join("\n\n");
    if (context.length > PROPOSAL_MAX_CHARS) {
      throw new ApiError(422, "proposal_too_long", "เอกสาร proposal ยาวเกินที่โมเดลรับได้ (เกิน 100,000 ตัวอักษร) — ไม่มีแผนถูกสร้าง");
    }

    let dmpId = input.dmp_id ?? null;
    let createdHere = false;
    if (dmpId !== null) {
      await this.findOwnedDmp(claims, dmpId, { live: true });
    } else {
      const planMode = (await dmpsRepo.projectPlanMode(this.db, input.project_id)).at(0)?.mode ?? "institutional";
      dmpId = (await dmpsRepo.create(this.db, { projectId: input.project_id, createdBy: claims.sub, planMode })).at(0)?.dmpId ?? null;
      createdHere = dmpId !== null;
    }
    await this.db.update(projects).set({ proposalFileId: input.file_id }).where(eq(projects.projectId, input.project_id));

    const q = await quotaGate(this.db, claims);
    const hint = quotaHint(q.limit, q.used);

    const events: AiSseEvent[] = [];
    let analyzedDraft: unknown = null;
    const emit = async (event: AiSseEvent): Promise<void> => {
      if (hint !== null && events.length === 0) {
        events.push(hint);
        await params.sink(hint);
      }
      if (event.event === "done" || event.event === "error") {
        let terminal: AiSseEvent = event;
        if (terminal.event === "done") {
          const targetId = dmpId;
          if (targetId !== null && draftWritable(analyzedDraft)) {
            const title =
              typeof analyzedDraft.title === "string" && analyzedDraft.title.trim() !== "" && analyzedDraft.title.length <= 500
                ? analyzedDraft.title
                : null;
            const written = await this.db.update(dmps).set({
              draft: analyzedDraft,
              draftRevision: sql`${dmps.draftRevision} + 1`,
              updatedAt: new Date(),
              ...(title !== null ? { title } : {}),
            }).where(and(eq(dmps.dmpId, targetId), isNull(dmps.archivedAt))).returning({ dmpId: dmps.dmpId });
            terminal =
              written.length > 0
                ? { ...terminal, dmp_id: targetId }
                : {
                    event: "error",
                    code: "plan_archived",
                    message: "The plan was archived while the AI worked on it; unarchive it and run again",
                    ...(terminal.usage !== undefined ? { usage: terminal.usage } : {}),
                  };
          } else {
            if (createdHere && targetId !== null) {
              await this.db.delete(dmps).where(eq(dmps.dmpId, targetId));
              dmpId = null;
            }
            terminal = {
              event: "error",
              code: "ai_provider_error",
              message: "โมเดลคืนร่างแผนที่ใช้เขียน draft ไม่ได้ — ลองรันใหม่",
              ...(terminal.usage !== undefined ? { usage: terminal.usage } : {}),
            };
          }
        } else if (createdHere && dmpId !== null) {
          await this.db.delete(dmps).where(eq(dmps.dmpId, dmpId));
          dmpId = null;
        }
        const usage = "usage" in terminal ? (terminal.usage ?? null) : null;
        await aiRepo.chargeQuota(this.db, claims.sub, usage);
        await aiRepo.insertEntryProject(this.db, {
          projectId: input.project_id,
          ownerId: claims.sub,
          kind: "event",
          content: { action: "analyze-proposal", dmp_id: dmpId, usage },
        });

        if (idem !== null) await aiRepo.setIdempotencySnapshot(this.db, idem.keyId, [...events, terminal]);
        events.push(terminal);
        await params.sink(terminal);
        return;
      }
      if (event.event === "proposal") analyzedDraft = event.proposal;
      events.push(event);
      await params.sink(event);
    };

    await emit({ event: "status", message: "กำลังประมวลผล" });
    const result = await this.completion.onceStructured({
      action: "analyze_proposal",
      system: prompts.systems.analyze_proposal,
      context,
      history: [],
      userMessage: input.direction ?? prompts.defaultUserMessages.analyze_proposal,
      signal: params.signal,
      onDelta: (text) => emit({ event: "delta", text }),
      schema: proposalDraftSchema,
    });
    const usageReport: AiUsageReport | null =
      result.usage === null
        ? null
        : {
            input_tokens: result.usage.promptTokens,
            output_tokens: result.usage.completionTokens,
            cached_input_tokens: result.usage.cachedTokens,
            total_tokens: result.usage.totalTokens,
          };
    const proposal = result.object;
    if (proposal === null || (result.finishReason !== "stop" && result.finishReason !== "length")) {
      await emit({
        event: "error",
        code: "ai_provider_error",
        message: result.finishReason === "stop" || result.finishReason === "length" ? "โมเดลคืนร่างแผนที่ใช้เขียน draft ไม่ได้ — ลองรันใหม่" : `โมเดลจบด้วย finish_reason=${result.finishReason}`,
        ...(usageReport !== null ? { usage: usageReport } : {}),
      });
      return { events, usage: usageReport, dmpId };
    }
    await emit({ event: "proposal", proposal });
    await emit({ event: "done", ...(dmpId !== null ? { dmp_id: dmpId } : {}), ...(usageReport !== null ? { usage: usageReport } : {}) });
    return { events, usage: usageReport, dmpId };
  }

  async projectThread(claims: AccessClaims, projectId: string, query: { before?: string; limit?: string }) {
    await this.projectsService.assertVisible(claims, projectId);
    const limit = query.limit === undefined ? undefined : Number.parseInt(query.limit, 10);
    if (limit !== undefined && (Number.isNaN(limit) || limit < 1 || limit > 100)) {
      throw new ApiError(400, "field_invalid", "limit ต้องเป็น 1..100", "/limit");
    }
    const page = await aiRepo.listEntriesProject(this.db, claims.sub, projectId, { before: query.before, limit });
    return { object: "list" as const, data: page.data, has_more: page.has_more, total_count: page.data.length };
  }

  async projectUpdateEntry(claims: AccessClaims, projectId: string, entryId: string, body: unknown) {
    await this.projectsService.assertVisible(claims, projectId);
    const parsed = updateEntrySchema.safeParse(body);
    if (!parsed.success) throw fieldInvalid(parsed.error);
    const entry = await aiRepo.findEntryProject(this.db, claims.sub, entryId);
    if (entry === null || entry.projectId !== projectId) throw new ApiError(404, "entry_not_found", "No such thread entry");
    if (entry.decision !== null) throw new ApiError(409, "proposal_settled", "โปรซัลนี้ถูกตัดสินไปแล้ว");
    const updated = await aiRepo.setDecisionProject(this.db, claims.sub, entryId, parsed.data.status, parsed.data.stale_reason);
    if (updated === null) throw new ApiError(404, "entry_not_found", "No such thread entry");
    return toEntryResponse(updated);
  }

  async projectClear(claims: AccessClaims, projectId: string) {
    await this.projectsService.assertVisible(claims, projectId);
    const { hidden, kept } = await aiRepo.clearThreadProject(this.db, claims.sub, projectId);
    return { object: "ai_thread" as const, project_id: projectId, hidden, kept };
  }

  private async findOwnedDmp(
    claims: AccessClaims,
    dmpId: string,
    options: { live?: boolean } = {},
  ): Promise<{ dmpId: string; status: string }> {
    if (claims.role !== "researcher") throw new ApiError(403, "not_a_researcher", "AI endpoints สำหรับเจ้าของแผนเท่านั้น");
    const row = (await dmpsRepo.findById(this.db, dmpId)).at(0);
    if (row === undefined || row.dmp.createdBy !== claims.sub) throw new ApiError(404, "dmp_not_found", "No DMP with that id");
    if (options.live) assertLive(row.dmp);
    return { dmpId: row.dmp.dmpId, status: row.dmp.status };
  }
}

function doneDmpId(events: AiSseEvent[]): string | null {
  const done = events.find((e) => e.event === "done");
  return done !== undefined && "dmp_id" in done && typeof done.dmp_id === "string" ? done.dmp_id : null;
}
