// rdm repository — outbox rdm_syncs (ADR-0032); enqueue อยู่ที่ dmps.repository (ใน tx ของ lifecycle)
import { and, eq, sql } from "drizzle-orm";
import { dmpVersions, dmps, notifications, rdmSyncs } from "@/database/schema/index.js";
import type { Db } from "@/features/dmps/dmps.repository.js";

export type RdmSyncRow = typeof rdmSyncs.$inferSelect;

export interface ClaimedSync {
  dmpId: string;
  versionNumber: number;
  attempts: number;
  rdmNodeId: string | null;
  claimToken: string;
}

export async function findSync(db: Db, dmpId: string): Promise<RdmSyncRow | undefined> {
  return (await db.select().from(rdmSyncs).where(eq(rdmSyncs.dmpId, dmpId)).limit(1)).at(0);
}

/**
 * claim แถวที่ถึงเวลา (queued) หรือค้าง (sending นานเกิน staleMinutes = worker ตาย)
 * SKIP LOCKED — หลาย worker ไม่ได้แถวซ้ำ; attempts นับครั้งที่เริ่มส่ง
 */
export async function claimDue(db: Db, input: { batchSize: number; staleMinutes: number; token: string }): Promise<ClaimedSync[]> {
  const result = await db.execute<{
    dmp_id: string;
    version_number: number;
    attempts: number;
    rdm_node_id: string | null;
    claim_token: string;
  }>(sql`
    update rdm_syncs
       set status = 'sending', attempts = attempts + 1, claim_token = ${input.token}, updated_at = now()
     where dmp_id in (
       select dmp_id from rdm_syncs
        where (status = 'queued' and next_attempt_at <= now())
           or (status = 'sending' and updated_at < now() - make_interval(mins => ${input.staleMinutes}))
        order by next_attempt_at
        limit ${input.batchSize}
        for update skip locked
     )
    returning dmp_id, version_number, attempts, rdm_node_id, claim_token`);
  return result.rows.map((r) => ({
    dmpId: r.dmp_id,
    versionNumber: r.version_number,
    attempts: r.attempts,
    rdmNodeId: r.rdm_node_id,
    claimToken: r.claim_token,
  }));
}

/** snapshot ของเวอร์ชันที่ต้องส่ง + ข้อมูลแผน */
export async function loadVersion(db: Db, dmpId: string, versionNumber: number) {
  return (
    await db
      .select({
        title: dmps.title,
        planMode: dmps.planMode,
        createdBy: dmps.createdBy,
        snapshot: dmpVersions.snapshot,
      })
      .from(dmpVersions)
      .innerJoin(dmps, eq(dmps.dmpId, dmpVersions.dmpId))
      .where(and(eq(dmpVersions.dmpId, dmpId), eq(dmpVersions.number, versionNumber)))
      .limit(1)
  ).at(0);
}

/**
 * ส่งสำเร็จ — node/url จดเสมอ (project ถูกสร้างไปแล้วจริง ห้ามหาย)
 * แต่สถานะ synced จดเฉพาะเมื่อ claim ยังเป็นของเรา (ไม่มี enqueue ใหม่แทรก)
 */
export async function markSynced(
  db: Db,
  input: { dmpId: string; token: string; versionNumber: number; nodeId: string; url: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(rdmSyncs)
      .set({ rdmNodeId: input.nodeId, rdmUrl: input.url.length > 0 ? input.url : null })
      .where(eq(rdmSyncs.dmpId, input.dmpId));
    await tx
      .update(rdmSyncs)
      .set({
        status: "synced",
        claimToken: null,
        lastError: null,
        syncedVersion: input.versionNumber,
        syncedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(rdmSyncs.dmpId, input.dmpId), eq(rdmSyncs.claimToken, input.token)));
  });
}

export async function markRetry(
  db: Db,
  input: { dmpId: string; token: string; nextAttemptAt: Date; error: string },
): Promise<void> {
  await db
    .update(rdmSyncs)
    .set({ status: "queued", claimToken: null, nextAttemptAt: input.nextAttemptAt, lastError: input.error, updatedAt: new Date() })
    .where(and(eq(rdmSyncs.dmpId, input.dmpId), eq(rdmSyncs.claimToken, input.token)));
}

/** เลิก retry — คืน true เมื่อแถวยังเป็นของเรา (ใช้ตัดสินว่าต้องแจ้งเตือนไหม) */
export async function markFailed(db: Db, input: { dmpId: string; token: string; error: string }): Promise<boolean> {
  const rows = await db
    .update(rdmSyncs)
    .set({ status: "failed", claimToken: null, lastError: input.error, updatedAt: new Date() })
    .where(and(eq(rdmSyncs.dmpId, input.dmpId), eq(rdmSyncs.claimToken, input.token)))
    .returning({ dmpId: rdmSyncs.dmpId });
  return rows.length > 0;
}

export async function notifyFailure(db: Db, input: { userId: string; dmpId: string; title: string; error: string }): Promise<void> {
  await db.insert(notifications).values({
    userId: input.userId,
    type: "rdm_sync_failed",
    title: `ส่งแผน "${input.title}" ไป GakuNin RDM ไม่สำเร็จ`,
    message: input.error,
    link: `/dmps/${input.dmpId}`,
    dmpId: input.dmpId,
  });
}
