import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { aiThreadEntries, idempotencyKeys, users } from "@/database/schema/index.js";
import type { Db } from "@/features/projects/projects.repository.js";
import type { AiThreadEntry } from "@/shared/contracts/ai.js";

export type EntryRow = typeof aiThreadEntries.$inferSelect;

function toEntry(row: EntryRow): AiThreadEntry {
  return {
    object: "ai_thread_entry",
    entry_id: row.entryId,
    dmp_id: row.dmpId,
    project_id: row.projectId,
    kind: row.kind,
    content: row.content,
    token_count: row.tokenCount,
    decision: row.decision,
    hidden: row.hiddenAt !== null,
    created_at: row.createdAt.toISOString(),
  };
}

export async function insertEntry(
  db: Db,
  input: { dmpId: string | null; ownerId: string; kind: "user" | "event" | "assistant"; content: unknown; tokenCount?: number },
): Promise<EntryRow> {
  const rows = await db.insert(aiThreadEntries).values({ ...input, tokenCount: input.tokenCount ?? 0 }).returning();
  const row = rows.at(0);
  if (row === undefined) throw new Error("insert ai_thread_entries returned no row");
  return row;
}

export async function listEntries(
  db: Db,
  ownerId: string,
  dmpId: string | null,
  options: { before?: string; limit?: number },
): Promise<{ data: AiThreadEntry[]; has_more: boolean }> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  let beforeCreated: Date | undefined;
  if (options.before !== undefined) {
    const anchor = (await db.select().from(aiThreadEntries).where(eq(aiThreadEntries.entryId, options.before)).limit(1)).at(0);
    if (anchor !== undefined) beforeCreated = anchor.createdAt;
  }
  const rows = await db
    .select()
    .from(aiThreadEntries)
    .where(
      and(
        eq(aiThreadEntries.ownerId, ownerId),
        dmpId === null ? isNull(aiThreadEntries.dmpId) : eq(aiThreadEntries.dmpId, dmpId),
        isNull(aiThreadEntries.hiddenAt),
        beforeCreated === undefined ? undefined : lt(aiThreadEntries.createdAt, beforeCreated),
      ),
    )
    .orderBy(desc(aiThreadEntries.createdAt))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  return { data: rows.slice(0, limit).reverse().map(toEntry), has_more: hasMore };
}

export async function setDecision(
  db: Db,
  ownerId: string,
  entryId: string,
  decision: "accepted" | "rejected" | "stale",
  staleReason?: string,
): Promise<EntryRow | null> {
  const content =
    staleReason === undefined
      ? undefined
      : sql`jsonb_set(${aiThreadEntries.content}, '{stale_reason}', to_jsonb(${staleReason}::text), true)`;
  const rows = await db
    .update(aiThreadEntries)
    .set({ decision, ...(content === undefined ? {} : { content }) })
    .where(and(eq(aiThreadEntries.entryId, entryId), eq(aiThreadEntries.ownerId, ownerId), eq(aiThreadEntries.kind, "assistant")))
    .returning();
  const row = rows.at(0);
  return row ?? null;
}

export async function clearThread(db: Db, ownerId: string, dmpId: string | null): Promise<{ hidden: number; kept: number }> {
  const scope = and(
    eq(aiThreadEntries.ownerId, ownerId),
    dmpId === null ? isNull(aiThreadEntries.dmpId) : eq(aiThreadEntries.dmpId, dmpId),
    isNull(aiThreadEntries.hiddenAt),
  );
  const total = await db.select({ id: aiThreadEntries.entryId }).from(aiThreadEntries).where(scope);
  const hiddenRows = await db
    .update(aiThreadEntries)
    .set({ hiddenAt: new Date() })
    .where(and(scope, sql`${aiThreadEntries.kind} <> 'event'`, sql`(${aiThreadEntries.decision} is null or ${aiThreadEntries.decision} <> 'accepted')`))
    .returning({ id: aiThreadEntries.entryId });
  return { hidden: hiddenRows.length, kept: total.length - hiddenRows.length };
}

export async function adoptThread(db: Db, ownerId: string, toDmpId: string): Promise<number> {
  const rows = await db
    .update(aiThreadEntries)
    .set({ dmpId: toDmpId })
    .where(and(eq(aiThreadEntries.ownerId, ownerId), isNull(aiThreadEntries.dmpId)))
    .returning({ id: aiThreadEntries.entryId });
  return rows.length;
}

export async function findEntry(db: Db, ownerId: string, entryId: string): Promise<EntryRow | null> {
  return (await db.select().from(aiThreadEntries).where(and(eq(aiThreadEntries.entryId, entryId), eq(aiThreadEntries.ownerId, ownerId))).limit(1)).at(0) ?? null;
}


export async function insertEntryProject(
  db: Db,
  input: { projectId: string; ownerId: string; kind: "user" | "event" | "assistant"; content: unknown; tokenCount?: number },
): Promise<EntryRow> {
  const rows = await db
    .insert(aiThreadEntries)
    .values({ projectId: input.projectId, ownerId: input.ownerId, kind: input.kind, content: input.content, tokenCount: input.tokenCount ?? 0 })
    .returning();
  const row = rows.at(0);
  if (row === undefined) throw new Error("insert ai_thread_entries returned no row");
  return row;
}

export async function listEntriesProject(
  db: Db,
  ownerId: string,
  projectId: string,
  options: { before?: string; limit?: number },
): Promise<{ data: AiThreadEntry[]; has_more: boolean }> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  let beforeCreated: Date | undefined;
  if (options.before !== undefined) {
    const anchor = (await db.select().from(aiThreadEntries).where(eq(aiThreadEntries.entryId, options.before)).limit(1)).at(0);
    if (anchor !== undefined) beforeCreated = anchor.createdAt;
  }
  const rows = await db
    .select()
    .from(aiThreadEntries)
    .where(
      and(
        eq(aiThreadEntries.ownerId, ownerId),
        eq(aiThreadEntries.projectId, projectId),
        isNull(aiThreadEntries.hiddenAt),
        beforeCreated === undefined ? undefined : lt(aiThreadEntries.createdAt, beforeCreated),
      ),
    )
    .orderBy(desc(aiThreadEntries.createdAt))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  return { data: rows.slice(0, limit).reverse().map(toEntry), has_more: hasMore };
}

export async function setDecisionProject(
  db: Db,
  ownerId: string,
  entryId: string,
  decision: "accepted" | "rejected" | "stale",
  staleReason?: string,
): Promise<EntryRow | null> {
  const content =
    staleReason === undefined
      ? undefined
      : sql`jsonb_set(${aiThreadEntries.content}, '{stale_reason}', to_jsonb(${staleReason}::text), true)`;
  const rows = await db
    .update(aiThreadEntries)
    .set({ decision, ...(content === undefined ? {} : { content }) })
    .where(and(eq(aiThreadEntries.entryId, entryId), eq(aiThreadEntries.ownerId, ownerId), eq(aiThreadEntries.kind, "assistant")))
    .returning();
  const row = rows.at(0);
  return row ?? null;
}

export async function clearThreadProject(db: Db, ownerId: string, projectId: string): Promise<{ hidden: number; kept: number }> {
  const scope = and(eq(aiThreadEntries.ownerId, ownerId), eq(aiThreadEntries.projectId, projectId), isNull(aiThreadEntries.hiddenAt));
  const total = await db.select({ id: aiThreadEntries.entryId }).from(aiThreadEntries).where(scope);
  const hiddenRows = await db
    .update(aiThreadEntries)
    .set({ hiddenAt: new Date() })
    .where(and(scope, sql`${aiThreadEntries.kind} <> 'event'`, sql`(${aiThreadEntries.decision} is null or ${aiThreadEntries.decision} <> 'accepted')`))
    .returning({ id: aiThreadEntries.entryId });
  return { hidden: hiddenRows.length, kept: total.length - hiddenRows.length };
}

export async function findEntryProject(db: Db, ownerId: string, entryId: string): Promise<EntryRow | null> {
  return (await db.select().from(aiThreadEntries).where(and(eq(aiThreadEntries.entryId, entryId), eq(aiThreadEntries.ownerId, ownerId))).limit(1)).at(0) ?? null;
}

export type IdempotencyRow = typeof idempotencyKeys.$inferSelect;

export async function findIdempotencyKey(db: Db, userId: string, key: string, action: string): Promise<IdempotencyRow | null> {
  return (
    (
      await db
        .select()
        .from(idempotencyKeys)
        .where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key), eq(idempotencyKeys.action, action)))
        .limit(1)
    ).at(0) ?? null
  );
}

export async function insertIdempotencyKey(db: Db, input: { key: string; userId: string; action: string }): Promise<IdempotencyRow> {
  const rows = await db
    .insert(idempotencyKeys)
    .values({ ...input, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) })
    .returning();
  const row = rows.at(0);
  if (row === undefined) throw new Error("insert idempotency_keys returned no row");
  return row;
}

export async function setIdempotencySnapshot(db: Db, keyId: string, snapshot: unknown): Promise<void> {
  await db
    .update(idempotencyKeys)
    .set({ responseSnapshot: snapshot, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) })
    .where(eq(idempotencyKeys.keyId, keyId));
}

export interface QuotaRow {
  userId: string;
  limit: number;
  used: number;
  resetsAt: Date;
}

export async function getQuota(db: Db, userId: string): Promise<QuotaRow> {
  const row = (await db.select().from(users).where(eq(users.userId, userId)).limit(1)).at(0);
  if (row === undefined) throw new Error("quota user missing");
  const nextReset = nextMonthStartUtc(row.quotaResetsAt !== null ? row.quotaResetsAt : new Date());
  if (row.quotaResetsAt !== null && row.quotaResetsAt.getTime() <= Date.now()) {
    await db.update(users).set({ aiTokenUsed: 0, quotaResetsAt: nextReset }).where(eq(users.userId, userId));
    return { userId, limit: row.aiTokenLimit, used: 0, resetsAt: nextReset };
  }
  const resetsAt = row.quotaResetsAt ?? nextReset;
  if (row.quotaResetsAt === null) {
    await db.update(users).set({ quotaResetsAt: nextReset }).where(eq(users.userId, userId));
  }
  return { userId, limit: row.aiTokenLimit, used: row.aiTokenUsed, resetsAt };
}

export async function chargeQuota(db: Db, userId: string, report: { input_tokens: number; output_tokens: number; cached_input_tokens: number } | null): Promise<number> {
  if (report === null) return 0;
  const uncached = Math.max(report.input_tokens - report.cached_input_tokens, 0);
  const charged = Math.ceil(report.output_tokens + uncached + report.cached_input_tokens * 0.1);
  await db
    .update(users)
    .set({ aiTokenUsed: sql`${users.aiTokenUsed} + ${charged}` })
    .where(eq(users.userId, userId));
  return charged;
}

function nextMonthStartUtc(from: Date): Date {
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
}

