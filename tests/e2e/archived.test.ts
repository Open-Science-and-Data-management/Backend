// Archived plans take no writes (plan_archived) — the backend holds this, not
// the frontend's checks. Covers every write path and the races that a check
// before the write alone would let through.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import { credentials, dmpVersions, dmps, notifications, projects, tasks, users } from "@/database/schema/index.js";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { AppModule } from "@/app.module.js";
import { loadConfig } from "@/shared/config/index.js";
import { createDb } from "@/database/client.js";
import * as repo from "@/features/dmps/dmps.repository.js";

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
    const run = await request(app.getHttpServer())
      .post(`/dmps/${id}/ai/chat`)
      .set("Authorization", `Bearer ${authorToken}`)
      .set("Idempotency-Key", "arch-key-1")
      .send({ message: "Anything" });
    expectArchived(run);
    const thread = await as(authorToken).get(`/dmps/${id}/ai-thread`);
    expect(thread.status).toBe(200);
  });

  it("still reads, and takes writes again once unarchived", async () => {
    const id = await newPlan();
    await archive(id);
    const read = await as(authorToken).get(`/dmps/${id}?include=draft`);
    expect(read.status).toBe(200);
    expect(read.body.archived_at).not.toBeNull();

    const back = await as(authorToken).post(`/dmps/${id}/unarchive`);
    expect(back.status).toBe(201);
    const save = await as(authorToken).put(`/dmps/${id}/draft`, {
      draft_revision: 1,
      draft: { ...VALID_DRAFT, title: "Back at work" },
    });
    expect(save.status).toBe(200);
    expect(save.body.draft.title).toBe("Back at work");
  });

  it("guards the write itself, not only the check before it", async () => {
    // The repository's writes, called as if the service's check had passed
    // just before the archive landed.
    const id = await submittedPlan();
    await archivedWhilePending(id);
    expect(await repo.updateDraft(db, id, { draft: VALID_DRAFT, expectedRevision: 1 })).toHaveLength(0);
    expect(await repo.resetDraftToSnapshot(db, id, {})).toHaveLength(0);
    await expect(
      repo.approveTx(db, {
        dmpId: id,
        number: 1,
        decidedBy: "x",
        note: null,
        approver: { user_id: "x", name: "x", position: "x", mbox: null },
      }),
    ).rejects.toMatchObject({ code: "plan_archived" });
  });

  it("never ends up archived while the committee decides, whichever comes first", async () => {
    for (let i = 0; i < 6; i += 1) {
      const id = await submittedPlan();
      const decision = i % 2 === 0 ? "approve" : "reject";
      const [archived, decided] = await Promise.all([
        as(authorToken).post(`/dmps/${id}/archive`),
        as(committeeToken).post(`/dmps/${id}/versions/1/${decision}`, { position: "Chair", note: "Needs work" }),
      ]);
      const row = await draftOf(id);
      // The plan was pending when the archive arrived, or the decision had
      // just put it in force: refused either way. The decision always lands.
      expect(decided.status, JSON.stringify(decided.body)).toBe(201);
      expect(archived.status).toBe(409);
      expect(["plan_pending_review", "plan_in_force"]).toContain(archived.body.error.code);
      expect(row.archivedAt).toBeNull();
    }
  });

  it("never applies a save after the archive that beat it", async () => {
    for (let i = 0; i < 6; i += 1) {
      const id = await newPlan();
      const [archived, saved] = await Promise.all([
        as(authorToken).post(`/dmps/${id}/archive`),
        as(authorToken).put(`/dmps/${id}/draft`, {
          draft_revision: 1,
          draft: { ...VALID_DRAFT, title: `Race ${i}` },
        }),
      ]);
      expect(archived.status).toBe(201);
      const row = await draftOf(id);
      // Either the save landed first (200, title changed), or it was refused
      // and the draft is untouched.
      if (saved.status === 200) expect((row.draft as { title: string }).title).toBe(`Race ${i}`);
      else {
        expectArchived(saved);
        expect((row.draft as { title: string }).title).toBe(VALID_DRAFT.title);
      }
    }
  });

  describe("when a plan may be archived (plan_pending_review)", () => {
    it("archives a draft", async () => {
      const id = await newPlan();
      const res = await as(authorToken).post(`/dmps/${id}/archive`);
      expect(res.status).toBe(201);
      expect(res.body.archived_at).not.toBeNull();
    });

    it("refuses a plan waiting on the committee, and changes nothing", async () => {
      const id = await submittedPlan();
      const before = await draftOf(id);
      const res = await as(authorToken).post(`/dmps/${id}/archive`);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("plan_pending_review");
      const after = await draftOf(id);
      expect(after.archivedAt).toBeNull();
      expect(after.status).toBe("pending");
      expect(after.draftRevision).toBe(before.draftRevision);
      expect(after.updatedAt).toEqual(before.updatedAt);
      // The committee can still decide.
      const approve = await as(committeeToken).post(`/dmps/${id}/versions/1/approve`, { position: "Chair" });
      expect(approve.status).toBe(201);
    });

    it("archives a plan sent back to draft once the committee has decided", async () => {
      const id = await submittedPlan();
      const reject = await as(committeeToken).post(`/dmps/${id}/versions/1/reject`, {
        position: "Chair",
        note: "Not this way",
      });
      expect(reject.status).toBe(201);
      expect((await draftOf(id)).status).toBe("draft");
      const res = await as(authorToken).post(`/dmps/${id}/archive`);
      expect(res.status).toBe(201);
    });

    it("refuses a plan the committee approved (in force)", async () => {
      const id = await submittedPlan();
      const approve = await as(committeeToken).post(`/dmps/${id}/versions/1/approve`, { position: "Chair" });
      expect(approve.status).toBe(201);
      const res = await as(authorToken).post(`/dmps/${id}/archive`);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("plan_in_force");
    });

    it("leaves an archived plan as it was when archived again", async () => {
      const id = await newPlan();
      await archive(id);
      const first = (await draftOf(id)).archivedAt;
      const again = await as(authorToken).post(`/dmps/${id}/archive`);
      expect(again.status).toBe(201);
      expect((await draftOf(id)).archivedAt).toEqual(first);
    });

    it("archive and submit at once: one wins, cleanly", async () => {
      for (let i = 0; i < 6; i += 1) {
        const id = await newPlan();
        const [archived, submitted] = await Promise.all([
          as(authorToken).post(`/dmps/${id}/archive`),
          as(authorToken).post(`/dmps/${id}/submit`, { draft_revision: 1 }),
        ]);
        const row = await draftOf(id);
        const versions = await db.select().from(dmpVersions).where(eq(dmpVersions.dmpId, id));
        if (archived.status === 201) {
          // Archive first: the submit was refused and left no version.
          expectArchived(submitted);
          expect(row.archivedAt).not.toBeNull();
          expect(versions).toHaveLength(0);
        } else {
          // Submit first: the archive was refused; the plan waits on review.
          expect(submitted.status).toBe(201);
          expect(archived.body.error.code).toBe("plan_pending_review");
          expect(row.archivedAt).toBeNull();
          expect(row.status).toBe("pending");
          expect(versions).toHaveLength(1);
        }
      }
    });

    it("guards the archive's own write against a submit that just committed", async () => {
      // The service's check passed on a draft; the submit commits before the
      // archive writes. The write itself must refuse.
      const id = await submittedPlan();
      expect(await repo.setArchived(db, id, true)).toHaveLength(0);
      expect((await draftOf(id)).archivedAt).toBeNull();
    });
  });
});
