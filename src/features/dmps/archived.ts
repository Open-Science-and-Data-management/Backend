// Archived plans take no writes (data integrity; audit F5 review, plan_archived).
// The frontend's checks are a courtesy: this is what holds. Every write to a
// plan either carries `archived_at is null` in its UPDATE's WHERE, or runs in
// a transaction that first locks the plan's row with `lockLivePlan`, so an
// archive can't land between the check and the write.
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { dmps } from "@/database/schema/index.js";
import type * as schema from "@/database/schema/index.js";
import { ApiError } from "@/shared/http/error-envelope.js";

export const planArchived = () =>
  new ApiError(409, "plan_archived", "The plan is archived; unarchive it before changing it");

/** Refuses a plan row already known to be archived. */
export function assertLive(dmp: { archivedAt: Date | null }): void {
  if (dmp.archivedAt !== null) throw planArchived();
}

type Tx = Parameters<Parameters<NodePgDatabase<typeof schema>["transaction"]>[0]>[0];

/**
 * Locks the plan's row for the rest of the transaction and refuses it if
 * archived. An archive arriving meanwhile waits for the transaction, then
 * applies to what it did; one that came first is seen here.
 */
export async function lockLivePlan(tx: Tx, dmpId: string): Promise<void> {
  const row = (
    await tx.select({ archivedAt: dmps.archivedAt }).from(dmps).where(eq(dmps.dmpId, dmpId)).for("update")
  ).at(0);
  if (row !== undefined) assertLive(row);
}
