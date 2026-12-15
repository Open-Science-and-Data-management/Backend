// e2e — SPEC-rdm-sync (ADR-0032): approve → outbox → worker → GakuNin RDM (client ปลอมผ่าน port)
// ตรวจ: enqueue ใน tx, synced + url, minor edit ส่งซ้ำที่ node เดิม, retry/backoff, failed + แจ้งเตือน,
// ส่งใหม่ด้วยมือ, กฎเห็นแผน, แผนยังไม่มีผล
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { credentials, dmps, notifications, projects, rdmSyncs, users } from "@/database/schema/index.js";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { AppModule } from "@/app.module.js";
import { loadConfig } from "@/shared/config/index.js";
import { createDb } from "@/database/client.js";
import { RDM_CLIENT, RdmError, type RdmClient, type RdmDepositInput } from "@/shared/ports/rdm-client.js";
import { RdmService } from "@/features/rdm/rdm.service.js";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/uni";
const { pool, db } = createDb(DATABASE_URL);

const dbReady = await db
  .execute(sql`select 1`)
  .then(
    () => true,
    () => false,
  );

/** RDM ปลอม — สั่งผลรอบถัดไปได้ */
class FakeRdm implements RdmClient {
  mode: "ok" | "retryable" | "fatal" = "ok";
  calls: RdmDepositInput[] = [];
  deposit(input: RdmDepositInput) {
    this.calls.push(input);
    if (this.mode === "retryable") return Promise.reject(new RdmError("GRDM upload file 503: down", true, 503));
    if (this.mode === "fatal") return Promise.reject(new RdmError("GRDM create project 401: bad token", false, 401));
    const nodeId = input.nodeId ?? "node-1";
    return Promise.resolve({ nodeId, projectUrl: `https://rdm.test/${nodeId}/` });
  }
}

const AUTHOR = {
  account_type: "institutional",
  name: "Rin",
  surname: "Dee",
  email: "e2e-rdm-a@example.edu",
  organization: "Uni",
  username: "e2e-rdm-a",
  password: "passw0rd8",
  confirm_password: "passw0rd8",
};
const OTHER = { ...AUTHOR, email: "e2e-rdm-o@example.edu", username: "e2e-rdm-o" };
const COMMITTEE = { ...AUTHOR, email: "e2e-rdm-m@example.edu", username: "e2e-rdm-m" };
const usernames = ["e2e-rdm-a", "e2e-rdm-o", "e2e-rdm-m"];

async function cleanup() {
  const ids = (await db.select({ userId: users.userId }).from(users).where(inArray(users.username, usernames))).map((r) => r.userId);
  if (ids.length === 0) return;
  const projectIds = (await db.select({ id: projects.projectId }).from(projects).where(inArray(projects.createdBy, ids))).map((r) => r.id);
  if (projectIds.length > 0) await db.delete(dmps).where(inArray(dmps.projectId, projectIds));
  await db.delete(projects).where(inArray(projects.createdBy, ids));
  await db.delete(credentials).where(inArray(credentials.username, usernames));
  await db.delete(users).where(inArray(users.userId, ids));
}

const VALID_DRAFT = {
  title: "RDM Sync DMP",
  description: "plan for the RDM sync test",
  language: "eng",
  begin_date: "2026-11-01",
  end_date: "2028-10-31",
  ethical_issues_exist: false,
  contributor: [{ name: "Rin", surname: "Dee", role: "Principal investigator", is_contact: true, email: "rin@example.edu" }],
  cost: [],
  dataset: [
    {
      dataset_id: "ds-rdm",
      type: "raw",
      title: "Sensor readings",
      access: "open",
      personal_data: "no",
      sensitive_data: "no",
      protection_level: "other",
      security_classification_level: "public",
      keyword: [],
      domain: "generic",
      domain_metadata: {},
      preservation: { repository: undefined, duration: undefined, doi_requested: false },
      distribution: [],
    },
  ],
  schema_version: "v3.0",
};

describe.skipIf(!dbReady)("rdm sync e2e — SPEC-rdm-sync", () => {
  let app: INestApplication;
  let worker: RdmService;
  const fake = new FakeRdm();
  let authorToken: string;
  let otherToken: string;
  let committeeToken: string;
  let authorId: string;
  let dmpId: string;
  let draftDmpId: string;

  const http = () => request(app.getHttpServer());
  const row = async () => (await db.select().from(rdmSyncs).where(eq(rdmSyncs.dmpId, dmpId))).at(0);
  /** ให้แถวถึงเวลา retry ทันที (แทนการรอ backoff จริง) */
  const makeDue = () => db.update(rdmSyncs).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(rdmSyncs.dmpId, dmpId));

  beforeAll(async () => {
    process.env.JWT_SECRET ??= "e2e-secret";
    await loadConfig();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RDM_CLIENT)
      .useValue(fake)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    worker = app.get(RdmService);
    await cleanup();

    const signUp = async (body: { username: string }) => {
      await http().post("/users").send(body);
      const signIn = await http().post("/auth/sessions").send({ username: body.username, password: "passw0rd8" });
      return signIn.body.access_token as string;
    };
    authorToken = await signUp(AUTHOR);
    otherToken = await signUp(OTHER);
    await signUp(COMMITTEE);
    await db.update(users).set({ role: "committee" }).where(eq(users.username, "e2e-rdm-m"));
    committeeToken = (await http().post("/auth/sessions").send({ username: "e2e-rdm-m", password: "passw0rd8" })).body.access_token;
    authorId = (await db.select({ id: users.userId }).from(users).where(eq(users.username, "e2e-rdm-a"))).at(0)?.id ?? "";

    const project = await http().post("/projects").set("Authorization", `Bearer ${authorToken}`).send({ project_name: "RDM e2e project" });
    const projectId = project.body.project_id as string;
    dmpId = (await http().post("/dmps").set("Authorization", `Bearer ${authorToken}`).send({ project_id: projectId })).body.dmp_id;
    draftDmpId = (await http().post("/dmps").set("Authorization", `Bearer ${authorToken}`).send({ project_id: projectId })).body.dmp_id;
  });

  afterAll(async () => {
    await cleanup();
    await app?.close();
    await pool.end();
  });

  it("ก่อนมีผล — not_queued; ส่งใหม่ไม่ได้ (409 plan_not_in_force)", async () => {
    const status = await http().get(`/dmps/${draftDmpId}/rdm`).set("Authorization", `Bearer ${authorToken}`);
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ object: "rdm_sync", status: "not_queued", version_number: null, rdm_url: null });

    const sync = await http().post(`/dmps/${draftDmpId}/rdm/sync`).set("Authorization", `Bearer ${authorToken}`);
    expect(sync.status).toBe(409);
    expect(sync.body.error.code).toBe("plan_not_in_force");
  });

  it("approve → queued ใน tx เดียวกัน → worker ส่ง → synced + url", async () => {
    await http().put(`/dmps/${dmpId}/draft`).set("Authorization", `Bearer ${authorToken}`).send({ draft_revision: 0, draft: VALID_DRAFT });
    expect((await http().post(`/dmps/${dmpId}/submit`).set("Authorization", `Bearer ${authorToken}`).send({ draft_revision: 1 })).status).toBe(201);
    expect(await row()).toBeUndefined(); // submit ยังไม่ทำให้มีผล

    const approve = await http()
      .post(`/dmps/${dmpId}/versions/1/approve`)
      .set("Authorization", `Bearer ${committeeToken}`)
      .send({ position: "Committee chair" });
    expect(approve.status).toBe(201);
    expect(await row()).toMatchObject({ status: "queued", versionNumber: 1, attempts: 0 });

    expect(await worker.runOnce()).toBeGreaterThanOrEqual(1);
    const call = fake.calls.find((c) => c.title === "RDM Sync DMP");
    expect(call?.nodeId).toBeNull();
    const sent = JSON.parse(call?.content.toString("utf8") ?? "{}");
    expect(sent).toMatchObject({ dmp_id: dmpId, version: 1, plan_mode: "institutional", dmp: { title: "RDM Sync DMP" } });

    const status = await http().get(`/dmps/${dmpId}/rdm`).set("Authorization", `Bearer ${committeeToken}`);
    expect(status.body).toMatchObject({ status: "synced", version_number: 1, synced_version: 1, attempts: 1, rdm_url: "https://rdm.test/node-1/", last_error: null });
  });

  it("minor edit → queued อีกรอบ → ส่งไป node เดิม", async () => {
    const cur = await http().get(`/dmps/${dmpId}?include=draft`).set("Authorization", `Bearer ${authorToken}`);
    const saved = await http()
      .put(`/dmps/${dmpId}/draft`)
      .set("Authorization", `Bearer ${authorToken}`)
      .send({ draft_revision: cur.body.draft_revision, draft: { ...VALID_DRAFT, description: "reworded" } });
    const minor = await http()
      .post(`/dmps/${dmpId}/minor-edits`)
      .set("Authorization", `Bearer ${authorToken}`)
      .send({ draft_revision: saved.body.draft_revision });
    expect(minor.status).toBe(201);
    expect(await row()).toMatchObject({ status: "queued", versionNumber: 1, rdmNodeId: "node-1" });

    fake.calls = [];
    await worker.runOnce();
    expect(fake.calls.at(0)?.nodeId).toBe("node-1");
    expect(JSON.parse(fake.calls.at(0)?.content.toString("utf8") ?? "{}").dmp.description).toBe("reworded");
    expect(await row()).toMatchObject({ status: "synced" });
  });

  it("RDM ล่ม → queued + backoff + last_error; ครบรอบ → failed + แจ้งผู้เขียน", async () => {
    await http().post(`/dmps/${dmpId}/rdm/sync`).set("Authorization", `Bearer ${authorToken}`);
    fake.mode = "retryable";
    await worker.runOnce();
    const after1 = await row();
    expect(after1).toMatchObject({ status: "queued", attempts: 1, lastError: "GRDM upload file 503: down" });
    expect((after1?.nextAttemptAt.getTime() ?? 0) - Date.now()).toBeGreaterThan(30_000); // retryBaseSeconds = 60

    // ไม่ถึงเวลา → ไม่ถูกหยิบ
    fake.calls = [];
    await worker.runOnce();
    expect(fake.calls.length).toBe(0);

    // เปลี่ยนเป็น error ที่ retry ไม่ได้ → failed ทันที
    fake.mode = "fatal";
    await makeDue();
    await worker.runOnce();
    const status = await http().get(`/dmps/${dmpId}/rdm`).set("Authorization", `Bearer ${authorToken}`);
    expect(status.body).toMatchObject({ status: "failed", attempts: 2, last_error: "GRDM create project 401: bad token", next_attempt_at: null });
    const notes = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, authorId), eq(notifications.type, "rdm_sync_failed")));
    expect(notes.length).toBe(1);
    expect(notes.at(0)?.link).toBe(`/dmps/${dmpId}`);
  });

  it("ส่งใหม่ด้วยมือ (202) → attempts เริ่มใหม่ → ผ่าน; node เดิมไม่หาย", async () => {
    fake.mode = "ok";
    const sync = await http().post(`/dmps/${dmpId}/rdm/sync`).set("Authorization", `Bearer ${committeeToken}`);
    expect(sync.status).toBe(202);
    expect(sync.body).toMatchObject({ status: "queued", attempts: 0, last_error: null });
    await worker.runOnce();
    expect(await row()).toMatchObject({ status: "synced", rdmNodeId: "node-1", attempts: 1 });
  });

  it("enqueue ใหม่ระหว่างส่ง → ผลรอบเก่าไม่ทับสถานะ queued", async () => {
    await http().post(`/dmps/${dmpId}/rdm/sync`).set("Authorization", `Bearer ${authorToken}`);
    const slow = new Promise<void>((resolve) => {
      const original = fake.deposit.bind(fake);
      fake.deposit = async (input) => {
        // ระหว่าง RDM กำลังตอบ มี approve/minor edit ใหม่เข้ามา
        await http().post(`/dmps/${dmpId}/rdm/sync`).set("Authorization", `Bearer ${authorToken}`);
        fake.deposit = original;
        resolve();
        return original(input);
      };
    });
    await worker.runOnce();
    await slow;
    expect(await row()).toMatchObject({ status: "queued", attempts: 0, rdmNodeId: "node-1" });
    await worker.runOnce();
    expect(await row()).toMatchObject({ status: "synced" });
  });

  it("กฎเห็นแผน — นักวิจัยคนอื่น 404", async () => {
    const res = await http().get(`/dmps/${dmpId}/rdm`).set("Authorization", `Bearer ${otherToken}`);
    expect(res.status).toBe(404);
    const sync = await http().post(`/dmps/${dmpId}/rdm/sync`).set("Authorization", `Bearer ${otherToken}`);
    expect(sync.status).toBe(404);
  });
});
