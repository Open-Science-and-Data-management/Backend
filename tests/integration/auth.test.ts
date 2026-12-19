// auth integration — sign-in, rotation, reuse detection ต่อ Postgres จริง (flow #1/#15 core)
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Logger } from "@nestjs/common";
import { AuthService } from "@/features/auth/auth.service.js";
import { sql } from "drizzle-orm";
import { loadConfig } from "@/shared/config/index.js";
import { createDb } from "@/database/client.js";
import { registrationSchema } from "@/shared/contracts/registration.js";
import * as usersRepo from "@/features/users/users.repository.js";
import { hashPassword } from "@/features/users/argon2.js";
import * as refresh from "@/features/auth/refresh.js";
import { hashToken } from "@/features/auth/refresh.js";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/uni";
const { pool, db } = createDb(DATABASE_URL);

const dbReady = await db
  .execute(sql`select 1`)
  .then(
    () => true,
    () => false,
  );

function form(overrides: Record<string, unknown> = {}) {
  return registrationSchema.parse({
    account_type: "citizen",
    name: "Aran",
    surname: "Saelim",
    email: "auth-aran@example.edu",
    username: "auth-aran",
    password: "passw0rd8",
    confirm_password: "passw0rd8",
    ...overrides,
  });
}

describe.skipIf(!dbReady)("refresh rotation + reuse detection (integration)", () => {
  beforeAll(async () => {
    process.env.JWT_SECRET ??= "integration-secret";
    await loadConfig();
    await db.execute(sql`delete from refresh_tokens`);
    await db.execute(sql`delete from credentials where username = 'auth-aran'`);
    await db.execute(sql`delete from users where username = 'auth-aran'`);
    await usersRepo.register(db, form(), await hashPassword("passw0rd8"));
  });

  afterAll(async () => {
    await db.execute(sql`delete from refresh_tokens`);
    await db.execute(sql`delete from credentials where username = 'auth-aran'`);
    await db.execute(sql`delete from users where username = 'auth-aran'`);
    await pool.end();
  });

  it("issues a family; rotation keeps the family and revokes the old token", async () => {
    const user = (await usersRepo.findByUsername(db, "auth-aran")).at(0);
    if (user === undefined) throw new Error("seed user missing");
    const first = await refresh.issueRefreshToken(db, user.userId);

    const consumed = await refresh.consumeRefreshToken(db, first.token);
    if (consumed.kind !== "active") throw new Error(`expected active, got ${consumed.kind}`);

    const rotated = await refresh.rotateRefreshToken(db, consumed.row);
    if (rotated === null) throw new Error("rotation lost a race it had no rival in");
    expect(rotated.row.familyId).toBe(first.row.familyId);

    // ทันทีหลัง rotate: แท็บอื่นที่ยังถือ cookie เดิม → superseded (ไม่ revoke family)
    expect((await refresh.consumeRefreshToken(db, first.token)).kind).toBe("superseded");

    // พ้น grace → reuse
    await db.execute(sql`update refresh_tokens set revoked_at = now() - interval '1 hour' where token_id = ${first.row.tokenId}`);
    const oldAgain = await refresh.consumeRefreshToken(db, first.token);
    expect(oldAgain.kind).toBe("reuse");
  });

  it("two refreshes racing with the same token rotate it once (audit F3/B1)", async () => {
    await db.execute(sql`delete from refresh_tokens`);
    const user = (await usersRepo.findByUsername(db, "auth-aran")).at(0);
    if (user === undefined) throw new Error("seed user missing");
    const first = await refresh.issueRefreshToken(db, user.userId);
    // ทั้งคู่อ่านเจอ active ก่อนอีกฝั่ง commit
    const [a, b] = await Promise.all([
      refresh.consumeRefreshToken(db, first.token),
      refresh.consumeRefreshToken(db, first.token),
    ]);
    if (a.kind !== "active" || b.kind !== "active") throw new Error("both reads should see an active token");
    const results = await Promise.all([refresh.rotateRefreshToken(db, a.row), refresh.rotateRefreshToken(db, b.row)]);
    expect(results.filter((r) => r !== null)).toHaveLength(1);
    // family มี active leaf ตัวเดียว
    expect(await refresh.activeSessionCount(db, user.userId)).toBe(1);
  });

  it("reuse revokes the whole family", async () => {
    await db.execute(sql`delete from refresh_tokens`); // เริ่ม family สะอาด — เทสก่อนหน้าเหลือ token active ของ user เดียวกัน
    const user = (await usersRepo.findByUsername(db, "auth-aran")).at(0);
    if (user === undefined) throw new Error("seed user missing");
    const first = await refresh.issueRefreshToken(db, user.userId);
    const consumed = await refresh.consumeRefreshToken(db, first.token);
    if (consumed.kind !== "active") throw new Error(`expected active, got ${consumed.kind}`);
    const rotated = await refresh.rotateRefreshToken(db, consumed.row);
    if (rotated === null) throw new Error("rotation lost a race it had no rival in");

    await refresh.revokeFamily(db, first.row.familyId);

    const presented = await refresh.consumeRefreshToken(db, rotated.token);
    expect(presented.kind).toBe("reuse"); // revoked → reuse semantics: sign in again
    expect((await refresh.activeSessionCount(db, user.userId))).toBe(0);
  });

  it("unknown and expired tokens are invalid", async () => {
    expect((await refresh.consumeRefreshToken(db, "rt_nope")).kind).toBe("invalid");
    const expired = { ...refresh.mintRefreshToken() };
    await db.execute(sql`insert into refresh_tokens (user_id, token_hash, family_id, expires_at)
      values ((select user_id from users where username = 'auth-aran'), ${hashToken(expired.token)}, gen_random_uuid(), now() - interval '1 day')`);
    expect((await refresh.consumeRefreshToken(db, expired.token)).kind).toBe("invalid");
  });

  // ---- audit F3 security behaviour, end to end through AuthService ----
  describe("refresh security behaviour (audit F3, pre-deploy review B)", () => {
    const service = () => new AuthService(db);
    const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const signedIn = async () => {
      await db.execute(sql`delete from refresh_tokens`);
      const user = (await usersRepo.findByUsername(db, "auth-aran")).at(0);
      if (user === undefined) throw new Error("seed user missing");
      return { user, first: await refresh.issueRefreshToken(db, user.userId) };
    };
    const code = (p: Promise<unknown>) => p.then(
        () => "ok",
        (e: unknown) => (e !== null && typeof e === "object" && "code" in e ? e.code : undefined),
      );
    const outOfGrace = (tokenId: string) =>
      db.execute(sql`update refresh_tokens set revoked_at = now() - interval '1 hour' where token_id = ${tokenId}`);

    beforeEach(() => warn.mockClear());

    it("1. a tab that raced the rotation is told to retry, gets no token, and the family survives", async () => {
      const { user, first } = await signedIn();
      const tabA = await service().refresh(first.token);
      expect(await code(service().refresh(first.token))).toBe("refresh_token_superseded");
      expect(await refresh.activeSessionCount(db, user.userId)).toBe(1); // ไม่มี token ใหม่ออกให้ tab B
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("refresh superseded"));
      // tab B retry ด้วย cookie ที่ browser ได้จาก tab A → ใช้ได้ปกติ
      expect(await code(service().refresh(tabA.refreshToken))).toBe("ok");
    });

    it("2. presenting the old token again, even within the window, is reuse: family revoked", async () => {
      const { user, first } = await signedIn();
      await service().refresh(first.token);
      expect(await code(service().refresh(first.token))).toBe("refresh_token_superseded");
      expect(await code(service().refresh(first.token))).toBe("refresh_token_reused");
      expect(await refresh.activeSessionCount(db, user.userId)).toBe(0);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("family revoked"));
    });

    it("3. the old token after its replacement was already used is reuse, within the window too", async () => {
      const { user, first } = await signedIn();
      const second = await service().refresh(first.token);
      await service().refresh(second.refreshToken); // token ใหม่ถูกหมุนต่อแล้ว
      expect(await code(service().refresh(first.token))).toBe("refresh_token_reused");
      expect(await refresh.activeSessionCount(db, user.userId)).toBe(0);
    });

    it("4. after the window the old token is rejected and the family revoked, as before", async () => {
      const { user, first } = await signedIn();
      const next = await service().refresh(first.token);
      await outOfGrace(first.row.tokenId);
      expect(await code(service().refresh(first.token))).toBe("refresh_token_reused");
      expect(await refresh.activeSessionCount(db, user.userId)).toBe(0);
      expect(await code(service().refresh(next.refreshToken))).toBe("refresh_token_reused");
    });

    it("5. a thief who refreshed first is cut off when the victim's retry repeats the old token", async () => {
      const { user, first } = await signedIn();
      const thief = await service().refresh(first.token); // token ถูกขโมยและใช้ก่อน
      // เหยื่อส่ง token เดิม: ครั้งแรกได้ superseded (แยกไม่ออกจากแท็บที่แข่งกัน)
      expect(await code(service().refresh(first.token))).toBe("refresh_token_superseded");
      // client retry แต่ cookie ไม่เคยเปลี่ยน (ไม่มีแท็บไหนได้ token ใหม่) → ส่ง token เดิมซ้ำ → reuse
      expect(await code(service().refresh(first.token))).toBe("refresh_token_reused");
      expect(await refresh.activeSessionCount(db, user.userId)).toBe(0);
      expect(await code(service().refresh(thief.refreshToken))).toBe("refresh_token_reused");
    });

    it("6. two refreshes racing on the same token: one rotates, the other is superseded, and it's logged", async () => {
      const { user, first } = await signedIn();
      const results = await Promise.all([code(service().refresh(first.token)), code(service().refresh(first.token))]);
      expect(results.sort()).toEqual(["ok", "refresh_token_superseded"]);
      expect(await refresh.activeSessionCount(db, user.userId)).toBe(1);
      expect(warn).toHaveBeenCalled();
    });
  });

});
