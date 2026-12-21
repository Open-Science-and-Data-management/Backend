import { randomBytes, createHash } from "node:crypto";
import { and, eq, isNull, sql, TransactionRollbackError } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { refreshTokens } from "@/database/schema/index.js";
import type * as schema from "@/database/schema/index.js";
import { config } from "@/shared/config/index.js";

export type Db = NodePgDatabase<typeof schema>;
export type RefreshRow = typeof refreshTokens.$inferSelect;

export function mintRefreshToken(): { token: string; tokenHash: string } {
  const token = `rt_${randomBytes(32).toString("base64url")}`;
  return { token, tokenHash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function issueRefreshToken(db: Pick<NodePgDatabase<typeof schema>, "insert">, userId: string, familyId?: string) {
  const { token, tokenHash } = mintRefreshToken();
  const [row] = await db
    .insert(refreshTokens)
    .values({
      userId,
      tokenHash,
      familyId: familyId ?? crypto.randomUUID(),
      expiresAt: new Date(Date.now() + config().auth.refreshTokenTtlDays * 24 * 60 * 60_000),
    })
    .returning();
  return { row, token };
}

export async function rotateRefreshToken(db: Db, old: RefreshRow): Promise<{ row: RefreshRow; token: string } | null> {
  return db.transaction(async (tx) => {
    const { row, token } = await issueRefreshToken(tx, old.userId, old.familyId);
    const claimed = await tx
      .update(refreshTokens)
      .set({ revokedAt: new Date(), replacedBy: row.tokenId })
      .where(and(eq(refreshTokens.tokenId, old.tokenId), isNull(refreshTokens.revokedAt), isNull(refreshTokens.replacedBy)))
      .returning({ tokenId: refreshTokens.tokenId });
    if (claimed.length === 0) {
      tx.rollback();
    }
    return { row, token };
  }).catch((error: unknown) => {
    if (error instanceof TransactionRollbackError) return null;
    throw error;
  });
}

export const ROTATION_GRACE_MS = 10_000;

export async function consumeRefreshToken(db: Db, token: string): Promise<
  | { kind: "invalid" }
  | { kind: "superseded"; row: RefreshRow }
  | { kind: "reuse"; row: RefreshRow }
  | { kind: "active"; row: RefreshRow }
> {
  const row = (await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, hashToken(token))).limit(1)).at(0);
  if (row === undefined || row.expiresAt.getTime() < Date.now()) return { kind: "invalid" };
  if (row.replacedBy !== null && row.revokedAt !== null && Date.now() - row.revokedAt.getTime() < ROTATION_GRACE_MS) {
    const next = (await db.select().from(refreshTokens).where(eq(refreshTokens.tokenId, row.replacedBy)).limit(1)).at(0);
    if (next !== undefined && next.revokedAt === null && next.replacedBy === null) return { kind: "superseded", row };
    return { kind: "reuse", row };
  }
  if (row.revokedAt !== null) return { kind: "reuse", row };

  if (row.replacedBy !== null) return { kind: "reuse", row };
  return { kind: "active", row };
}

export async function claimGrace(db: Db, row: RefreshRow): Promise<boolean> {
  const claimed = await db
    .update(refreshTokens)
    .set({ revokedAt: sql`${refreshTokens.revokedAt} - make_interval(secs => ${ROTATION_GRACE_MS / 1000})` })
    .where(
      and(
        eq(refreshTokens.tokenId, row.tokenId),
        sql`${refreshTokens.revokedAt} > now() - make_interval(secs => ${ROTATION_GRACE_MS / 1000})`,
      ),
    )
    .returning({ tokenId: refreshTokens.tokenId });
  return claimed.length > 0;
}

export async function revokeFamily(db: Db, familyId: string) {
  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
}

export async function revokeToken(db: Db, tokenId: string) {
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.tokenId, tokenId), isNull(refreshTokens.revokedAt)));
}

export async function activeSessionCount(db: Db, userId: string) {
  const row = (
    await db
      .select({ n: sql<number>`count(*)::int` })
      .from(refreshTokens)
      .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)))
  ).at(0);
  return row === undefined ? 0 : row.n;
}

