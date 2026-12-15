// rdm service — สถานะ/ส่งใหม่ + worker ส่ง outbox ไป GakuNin RDM (ADR-0032, SPEC-rdm-sync)
import { randomUUID } from "node:crypto";
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import type { AccessClaims } from "@/features/auth/jwt.js";
import { DmpsService } from "@/features/dmps/dmps.service.js";
import { enqueueRdmSync, type Db } from "@/features/dmps/dmps.repository.js";
import { DB } from "@/database/database.module.js";
import { config } from "@/shared/config/index.js";
import { ApiError } from "@/shared/http/error-envelope.js";
import { RDM_CLIENT, RdmError, type RdmClient } from "@/shared/ports/rdm-client.js";
import { buildRdmDeposit, nextRetryDelaySeconds, rdmProjectLabel } from "@/shared/domain-engine/rdm-deposit.js";
import * as repo from "./rdm.repository.js";

export interface RdmSyncResponse {
  object: "rdm_sync";
  dmp_id: string;
  status: "not_queued" | "queued" | "sending" | "synced" | "failed";
  version_number: number | null;
  synced_version: number | null;
  attempts: number;
  max_attempts: number;
  next_attempt_at: Date | null;
  last_error: string | null;
  rdm_url: string | null;
  synced_at: Date | null;
  worker_enabled: boolean;
}

@Injectable()
export class RdmService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger("RdmSync");
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(RDM_CLIENT) private readonly client: RdmClient,
    @Inject(DmpsService) private readonly dmps: DmpsService,
  ) {}

  onModuleInit(): void {
    const cfg = config().rdm;
    // test สั่ง runOnce() เองให้ผลแน่นอน — ไม่ให้ worker เบื้องหลังแย่งแถวของ suite อื่น
    if (!cfg.enabled || process.env.VITEST !== undefined) return;
    this.timer = setInterval(() => void this.tick(), cfg.pollSeconds * 1000);
    this.timer.unref();
    this.logger.log(`worker on — every ${String(cfg.pollSeconds)}s, ${cfg.mock ? "mock client" : cfg.apiUrl}`);
  }

  onModuleDestroy(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  /** GET /dmps/{id}/rdm — เห็นได้เท่าที่เห็นแผน */
  async status(claims: AccessClaims, dmpId: string): Promise<RdmSyncResponse> {
    await this.dmps.get(claims, dmpId, []);
    return toResponse(dmpId, await repo.findSync(this.db, dmpId));
  }

  /** POST /dmps/{id}/rdm/sync — ส่งเวอร์ชันที่มีผลใหม่ทันที (เริ่มนับ attempts ใหม่) */
  async resync(claims: AccessClaims, dmpId: string): Promise<RdmSyncResponse> {
    const plan = await this.dmps.get(claims, dmpId, []);
    if (plan.active_version === null) {
      throw new ApiError(409, "plan_not_in_force", "Only a plan in force can be sent to GakuNin RDM");
    }
    await enqueueRdmSync(this.db, dmpId, plan.active_version);
    if (this.timer !== undefined) void this.tick();
    return toResponse(dmpId, await repo.findSync(this.db, dmpId));
  }

  /** ส่งหนึ่งรอบ — คืนจำนวนแถวที่ลองส่ง; ซ้อนกันไม่ได้ */
  async runOnce(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const cfg = config().rdm;
      const claimed = await repo.claimDue(this.db, {
        batchSize: cfg.batchSize,
        staleMinutes: cfg.staleMinutes,
        token: randomUUID(),
      });
      for (const row of claimed) await this.send(row);
      return claimed.length;
    } finally {
      this.running = false;
    }
  }

  private async tick(): Promise<void> {
    try {
      await this.runOnce();
    } catch (error) {
      this.logger.error(`tick failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async send(row: repo.ClaimedSync): Promise<void> {
    const cfg = config().rdm;
    const plan = await repo.loadVersion(this.db, row.dmpId, row.versionNumber);
    if (plan === undefined) {
      await repo.markFailed(this.db, { dmpId: row.dmpId, token: row.claimToken, error: `version ${String(row.versionNumber)} not found` });
      return;
    }
    const snapshot = (plan.snapshot ?? {}) as Record<string, unknown>;
    const doc = buildRdmDeposit(snapshot, {
      dmpId: row.dmpId,
      versionNumber: row.versionNumber,
      planMode: plan.planMode,
      exportedAt: new Date(),
    });
    try {
      const result = await this.client.deposit({
        nodeId: row.rdmNodeId,
        ...rdmProjectLabel(snapshot, plan.title),
        fileName: cfg.fileName,
        content: Buffer.from(JSON.stringify(doc, null, 2), "utf8"),
      });
      await repo.markSynced(this.db, {
        dmpId: row.dmpId,
        token: row.claimToken,
        versionNumber: row.versionNumber,
        nodeId: result.nodeId,
        url: result.projectUrl,
      });
    } catch (error) {
      const err = error instanceof RdmError ? error : new RdmError(error instanceof Error ? error.message : String(error), true);
      const delay = nextRetryDelaySeconds(row.attempts, err.retryable, {
        maxAttempts: cfg.maxAttempts,
        baseSeconds: cfg.retryBaseSeconds,
        maxSeconds: cfg.retryMaxSeconds,
      });
      if (delay !== null) {
        await repo.markRetry(this.db, {
          dmpId: row.dmpId,
          token: row.claimToken,
          nextAttemptAt: new Date(Date.now() + delay * 1000),
          error: err.message,
        });
        return;
      }
      this.logger.warn(`dmp ${row.dmpId} gave up after ${String(row.attempts)} attempt(s): ${err.message}`);
      const stillOurs = await repo.markFailed(this.db, { dmpId: row.dmpId, token: row.claimToken, error: err.message });
      if (stillOurs) {
        await repo.notifyFailure(this.db, { userId: plan.createdBy, dmpId: row.dmpId, title: plan.title, error: err.message });
      }
    }
  }
}

function toResponse(dmpId: string, row: repo.RdmSyncRow | undefined): RdmSyncResponse {
  const cfg = config().rdm;
  return {
    object: "rdm_sync",
    dmp_id: dmpId,
    status: row?.status ?? "not_queued",
    version_number: row?.versionNumber ?? null,
    synced_version: row?.syncedVersion ?? null,
    attempts: row?.attempts ?? 0,
    max_attempts: cfg.maxAttempts,
    next_attempt_at: row?.status === "queued" ? row.nextAttemptAt : null,
    last_error: row?.lastError ?? null,
    rdm_url: row?.rdmUrl ?? null,
    synced_at: row?.syncedAt ?? null,
    worker_enabled: cfg.enabled,
  };
}
