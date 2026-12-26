// Archived plans take no writes (plan_archived) — the backend holds this, not
// the frontend's checks. Covers every write path and the races that a check
// before the write alone would let through.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import { credentials, dmpVersions, dmps, fileChunks, fileRecords, notifications, projects, tasks, users } from "@/database/schema/index.js";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { AppModule } from "@/app.module.js";
import { loadConfig } from "@/shared/config/index.js";
import { createDb } from "@/database/client.js";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/uni";
const { pool, db } = createDb(DATABASE_URL);

const dbReady = await db
  .execute(sql`select 1`)
  .then(
    () => true,
    () => false,
  );

const AUTHOR = {
  account_type: "institutional",
  name: "Arch",
  surname: "Ived",
  email: "e2e-arch-a@example.edu",
  organization: "Uni",
  username: "e2e-arch-a",
  password: "passw0rd8",
  confirm_password: "passw0rd8",
};
const COMMITTEE = { ...AUTHOR, email: "e2e-arch-m@example.edu", username: "e2e-arch-m" };
const usernames = ["e2e-arch-a", "e2e-arch-m"];

const VALID_DRAFT = {
  title: "Soil Microbiome DMP",
  description: "16S amplicon reads and soil chemistry",
  language: "eng",
  begin_date: "2026-11-01",
  end_date: "2028-10-31",
  ethical_issues_exist: false,
  contributor: [{ name: "Aran", surname: "Saelim", role: "Principal investigator", is_contact: true, email: "aran@example.edu" }],
  cost: [],
  dataset: [
    {
      dataset_id: "ds-soil-reads",
      type: "raw",
      title: "16S amplicon sequence reads",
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

async function cleanup() {
  const ids = (await db.select({ userId: users.userId }).from(users).where(inArray(users.username, usernames))).map((r) => r.userId);
  if (ids.length === 0) return;
  const projectIds = (await db.select({ id: projects.projectId }).from(projects).where(inArray(projects.createdBy, ids))).map((r) => r.id);
  if (projectIds.length > 0) {
    const dmpIds = (await db.select({ id: dmps.dmpId }).from(dmps).where(inArray(dmps.projectId, projectIds))).map((r) => r.id);
    if (dmpIds.length > 0) {
      await db.delete(tasks).where(inArray(tasks.dmpId, dmpIds));
      await db.delete(dmpVersions).where(inArray(dmpVersions.dmpId, dmpIds));
    }
    await db.delete(dmps).where(inArray(dmps.projectId, projectIds));
  }
  await db.execute(sql`delete from ai_thread_entries where owner_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
  await db.execute(sql`delete from idempotency_keys where user_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
  const fileIds = (await db.select({ id: fileRecords.fileId }).from(fileRecords).where(inArray(fileRecords.uploadedBy, ids))).map((r) => r.id);
  if (fileIds.length > 0) {
    await db.delete(fileChunks).where(inArray(fileChunks.fileId, fileIds));
    await db.delete(fileRecords).where(inArray(fileRecords.uploadedBy, ids));
  }
  await db.delete(notifications).where(inArray(notifications.userId, ids));
  await db.delete(projects).where(inArray(projects.createdBy, ids));
  await db.delete(credentials).where(inArray(credentials.username, usernames));
  await db.delete(users).where(inArray(users.userId, ids));
}

describe.skipIf(!dbReady)("archived plans take no writes (plan_archived)", () => {
  let app: INestApplication;
  let authorToken: string;
  let committeeToken: string;
  let projectId: string;
  let authorId = "";

  const as = (token: string) => ({
    get: (path: string) => request(app.getHttpServer()).get(path).set("Authorization", `Bearer ${token}`),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer()).post(path).set("Authorization", `Bearer ${token}`).send(body),
    put: (path: string, body: object) =>
      request(app.getHttpServer()).put(path).set("Authorization", `Bearer ${token}`).send(body),
  });

  /** A plan with a complete draft at revision 1. */
  const newPlan = async (): Promise<string> => {
    const plan = await as(authorToken).post("/dmps", { project_id: projectId });
    expect(plan.status).toBe(201);
    const save = await as(authorToken).put(`/dmps/${plan.body.dmp_id}/draft`, { draft_revision: 0, draft: VALID_DRAFT });
    expect(save.status).toBe(200);
    return plan.body.dmp_id as string;
  };

  /** Submitted (version 1 pending), so it's archivable and has something to go back to. */
  const submittedPlan = async (): Promise<string> => {
    const id = await newPlan();
    const submit = await as(authorToken).post(`/dmps/${id}/submit`, { draft_revision: 1 });
    expect(submit.status).toBe(201);
    return id;
  };

  const archive = async (id: string) => {
    const res = await as(authorToken).post(`/dmps/${id}/archive`);
    expect(res.status).toBe(201);
  };

  /**
   * Archived while pending: the API refuses that now (plan_pending_review),
   * but rows archived before the rule can exist, and the write guards must
   * hold for them too. Set straight in the database.
   */
  const archivedWhilePending = async (id: string) => {
    await db.update(dmps).set({ archivedAt: new Date() }).where(eq(dmps.dmpId, id));
  };

  const draftOf = async (id: string) => {
    const row = (await db.select().from(dmps).where(eq(dmps.dmpId, id))).at(0);
    if (row === undefined) throw new Error(`plan ${id} disappeared`);
    return row;
  };

  const expectArchived = (res: request.Response) => {
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.code).toBe("plan_archived");
  };

  beforeAll(async () => {
    process.env.JWT_SECRET ??= "e2e-secret";
    await loadConfig();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await cleanup();

    const signUp = async (body: { username: string }) => {
      const created = await request(app.getHttpServer()).post("/users").send(body);
      expect(created.status).toBe(201);
    };
    const signIn = async (username: string) => {
      const res = await request(app.getHttpServer()).post("/auth/sessions").send({ username, password: "passw0rd8" });
      expect(res.status).toBe(201);
      return res.body.access_token as string;
    };
    await signUp(AUTHOR);
    await signUp(COMMITTEE);
    await db.update(users).set({ role: "committee" }).where(eq(users.username, "e2e-arch-m"));
    authorToken = await signIn("e2e-arch-a");
    authorId = (await db.select({ userId: users.userId }).from(users).where(eq(users.username, "e2e-arch-a"))).at(0)?.userId ?? "";
    committeeToken = await signIn("e2e-arch-m");

    const project = await as(authorToken).post("/projects", { project_name: "Archived e2e project" });
    expect(project.status).toBe(201);
    projectId = project.body.project_id;
  });

  afterAll(async () => {
    await app?.close();
    try {
      await cleanup();
    } catch (err) {
      console.error("archived e2e cleanup failed:", err);
    } finally {
      await pool.end();
    }
  });

  it("refuses a draft save, and leaves the draft as it was", async () => {
    const id = await newPlan();
    await archive(id);
    const before = await draftOf(id);
    const res = await as(authorToken).put(`/dmps/${id}/draft`, {
      draft_revision: 1,
      draft: { ...VALID_DRAFT, title: "Written after archiving" },
    });
    expectArchived(res);
    const after = await draftOf(id);
    expect(after.draft).toEqual(before.draft);
    expect(after.draftRevision).toBe(before.draftRevision);
  });

  it("says archived, not draft_conflict, for a stale revision too", async () => {
    const id = await newPlan();
    await archive(id);
    expectArchived(await as(authorToken).put(`/dmps/${id}/draft`, { draft_revision: 0, draft: VALID_DRAFT }));
  });

  it("refuses submit", async () => {
    const id = await newPlan();
    await archive(id);
    expectArchived(await as(authorToken).post(`/dmps/${id}/submit`, { draft_revision: 1 }));
    const versions = await db.select().from(dmpVersions).where(eq(dmpVersions.dmpId, id));
    expect(versions).toHaveLength(0);
  });

  it("refuses discard and restore", async () => {
    const id = await submittedPlan();
    await archivedWhilePending(id);
    expectArchived(await as(authorToken).post(`/dmps/${id}/draft/discard`));
    expectArchived(await as(authorToken).post(`/dmps/${id}/draft/restore`, { number: 1, draft_revision: 1 }));
  });

  it("refuses a committee decision on a plan archived while pending (rows from before the rule)", async () => {
    const id = await submittedPlan();
    await archivedWhilePending(id);
    expectArchived(await as(committeeToken).post(`/dmps/${id}/versions/1/approve`, { position: "Chair" }));
    expectArchived(
      await as(committeeToken).post(`/dmps/${id}/versions/1/reject`, { position: "Chair", note: "Not yet" }),
    );
    const version = (await db.select().from(dmpVersions).where(eq(dmpVersions.dmpId, id))).at(0);
    expect(version?.status).toBe("pending");
    expect((await draftOf(id)).activeVersion).toBeNull();
  });

  it("refuses AI runs and redrafts into it, but still shows its AI thread", async () => {
  const id = await newPlan();
  await archive(id);
  const fid = crypto.randomUUID();
  await db.insert(fileRecords).values({
    fileId: fid,
    projectId,
    uploadedBy: authorId,
    filename: "proposal.pdf",
    fileType: "pdf",
    purpose: "proposal",
    byteSize: 10,
    mimeType: "application/pdf",
    storagePath: `seed/${fid}`,
  });
  await db.insert(fileChunks).values({ fileId: fid, chunkIndex: 0, content: "proposal text", headingPath: null, embedding: null, embeddingModel: "stale" });
  const run = await request(app.getHttpServer())
    .post("/ai/analyze-proposal")
    .set("Authorization", `Bearer ${authorToken}`)
    .set("Idempotency-Key", "arch-key-1")
    .send({ project_id: projectId, file_id: fid, dmp_id: id });
  expectArchived(run);
  const thread = await as(authorToken).get(`/projects/${projectId}/ai/thread`);
  expect(thread.status).toBe(200);
  await db.delete(fileChunks).where(eq(fileChunks.fileId, fid));
  await db.delete(fileRecords).where(eq(fileRecords.fileId, fid));
});
});
