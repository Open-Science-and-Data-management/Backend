import { Inject, Injectable } from "@nestjs/common";
import { projectChatInputSchema, type RagSource } from "@/shared/contracts/ai.js";
import type { AiUsage } from "@/shared/ports/ai-client.js";
import type { AiSseEvent } from "@/shared/contracts/envelope.js";
import { ApiError, fieldInvalid } from "@/shared/http/error-envelope.js";
import type { AccessClaims } from "@/features/auth/jwt.js";
import { DB } from "@/database/database.module.js";
import type { Db } from "@/features/projects/projects.repository.js";
import { ProjectsService } from "@/features/projects/projects.service.js";
import { FilesService } from "@/features/files/files.service.js";
import { AiCompletion } from "./ai-completion.js";
import * as aiRepo from "./ai.repository.js";
import * as filesRepo from "@/features/files/files.repository.js";
import { idempotencyGate, quotaGate, quotaHint, requireIdempotencyKey } from "./ai.gates.js";
import { prompts } from "./prompts/prompts.js";
import type { AiUsageReport } from "@/shared/contracts/ai.js";

function entryText(content: unknown): string {
  if (content !== null && typeof content === "object" && "text" in content) {
    const text = content.text;
    if (typeof text === "string") return text;
  }
  return JSON.stringify(content);
}

function roundScore(score: number): number {
  return Math.round(score * 10_000) / 10_000;
}

export interface RagChatParams {
  claims: AccessClaims;
  projectId: string;
  body: unknown;
  idempotencyKey: string;
  signal?: AbortSignal;
  sink: (event: AiSseEvent) => void | Promise<void>;
}

export interface RagChatResult {
  events: AiSseEvent[];
  usage: AiUsageReport | null;
}

@Injectable()
export class RagChatService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ProjectsService) private readonly projectsService: ProjectsService,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(AiCompletion) private readonly completion: AiCompletion,
  ) {}

  async chat(params: RagChatParams): Promise<RagChatResult> {
    const { claims } = params;
    const idempotencyKey = requireIdempotencyKey(params.idempotencyKey);
    const parsed = projectChatInputSchema.safeParse(params.body);
    if (!parsed.success) throw fieldInvalid(parsed.error);
    const input = parsed.data;

    await this.projectsService.assertVisible(claims, params.projectId);
    await this.assertFilesInProject(input.file_ids, params.projectId);

    const { idem, snapshot } = await idempotencyGate(this.db, claims, idempotencyKey, "rag-chat");
    if (snapshot !== null) {
      for (const event of snapshot) await params.sink(event);
      return { events: snapshot, usage: null };
    }

    const q = await quotaGate(this.db, claims);
    const hint = quotaHint(q.limit, q.used);

    const events: AiSseEvent[] = [];
    let lastText = "";
    let sources: RagSource[] = [];
    let context = "";
    const emit = async (event: AiSseEvent): Promise<void> => {
      if (event.event === "delta") lastText += event.text;
      events.push(event);
      await params.sink(event);
    };

    await aiRepo.insertEntryProject(this.db, { projectId: params.projectId, ownerId: claims.sub, kind: "user", content: { text: input.message } });

    if (hint !== null) await emit(hint);
    const retrieved = await this.files.retrieveProject(claims, params.projectId, input.message, input.file_ids);
    sources = retrieved.map((s) => ({ file_id: s.file_id, filename: s.filename, heading_path: s.heading_path, score: roundScore(s.score) }));
    context = retrieved
      .map((s) => `<source file="${s.filename}" heading="${s.heading_path ?? ""}" score="${String(roundScore(s.score))}">\n${s.content}\n</source>`)
      .join("\n");

    let usage: AiUsage | null = null;
    try {
      const result = await this.completion.once({
        action: "rag_chat",
        system: prompts.systems.rag_chat,
        context,
        history: await this.history(claims.sub, params.projectId),
        userMessage: input.message,
        signal: params.signal,
        onDelta: async (text) => {
          await emit({ event: "delta", text });
        },
      });
      usage = result.usage;
      if (result.finishReason !== "stop" && result.finishReason !== "length") {
        throw new ApiError(502, "ai_provider_error", `โมเดลจบด้วย finish_reason=${result.finishReason}`);
      }
    } catch (e) {
      const errorEvent: AiSseEvent = { event: "error", code: "ai_provider_error", message: e instanceof Error ? e.message : "unknown error" };
      await emit(errorEvent);
      return { events, usage: null };
    }

    const done: AiSseEvent & { event: "done" } = { event: "done" };
    done.entry_id = (
      await aiRepo.insertEntryProject(this.db, {
        projectId: params.projectId,
        ownerId: claims.sub,
        kind: "assistant",
        content: { action: "rag_chat", text: lastText, sources },
        tokenCount: usage?.totalTokens ?? 0,
      })
    ).entryId;
    await aiRepo.insertEntryProject(this.db, {
      projectId: params.projectId,
      ownerId: claims.sub,
      kind: "event",
      content: { action: "rag_chat", usage: usage ?? null },
    });
    done.project_id = params.projectId;
    if (usage !== null) {
      done.usage = {
        input_tokens: usage.promptTokens,
        output_tokens: usage.completionTokens,
        cached_input_tokens: usage.cachedTokens,
        total_tokens: usage.totalTokens,
      };
    }
    done.sources = sources;
    await emit(done);

    const report =
      usage === null
        ? null
        : { input_tokens: usage.promptTokens, output_tokens: usage.completionTokens, cached_input_tokens: usage.cachedTokens };
    await aiRepo.chargeQuota(this.db, claims.sub, report);
    if (idem !== null) await aiRepo.setIdempotencySnapshot(this.db, idem.keyId, events);
    const usageReport: AiUsageReport | null =
      usage === null
        ? null
        : {
            input_tokens: usage.promptTokens,
            output_tokens: usage.completionTokens,
            cached_input_tokens: usage.cachedTokens,
            total_tokens: usage.totalTokens,
          };
    return { events, usage: usageReport };
  }

  private async assertFilesInProject(fileIds: string[] | undefined, projectId: string): Promise<void> {
    if (fileIds === undefined || fileIds.length === 0) return;
    const rows = await filesRepo.listForProject(this.db, projectId);
    const known = new Set(rows.map((r) => r.fileId));
    for (const id of fileIds) {
      if (!known.has(id)) throw new ApiError(404, "file_not_found", "No such file on the project");
    }
  }

  private async history(ownerId: string, projectId: string) {
    const page = await aiRepo.listEntriesProject(this.db, ownerId, projectId, { limit: 10 });
    return page.data
      .filter((e) => e.kind === "user" || e.kind === "assistant")
      .map((e) =>
        e.kind === "user"
          ? { role: "user" as const, content: entryText(e.content), toolCalls: [] }
          : { role: "assistant" as const, content: entryText(e.content), toolCalls: [] },
      );
  }
}
