import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { dmps } from "@/database/schema/index.js";
import type * as schema from "@/database/schema/index.js";
import { ApiError } from "@/shared/http/error-envelope.js";

export const planArchived = () =>
  new ApiError(409, "plan_archived", "The plan is archived; unarchive it before changing it");

export function assertLive(dmp: { archivedAt: Date | null }): void {
  if (dmp.archivedAt !== null) throw planArchived();
}

type Tx = Parameters<Parameters<NodePgDatabase<typeof schema>["transaction"]>[0]>[0];

export async function lockLivePlan(tx: Tx, dmpId: string): Promise<void> {
  const row = (
    await tx.select({ archivedAt: dmps.archivedAt }).from(dmps).where(eq(dmps.dmpId, dmpId)).for("update")
  ).at(0);
  if (row !== undefined) assertLive(row);
}
