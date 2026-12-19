// e2e flow #18 — file lifecycle: upload limits, download, supersede, archive, 409 file_in_use
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { eq, inArray, sql } from "drizzle-orm";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { AppModule } from "@/app.module.js";
import { createDb } from "@/database/client.js";
import { AI_CLIENT } from "@/shared/ports/ai-client.js";
import { MockAiClient } from "@/shared/adapters/mock-ai/mock-ai-client.js";
import { credentials, dmps, fileChunks, fileRecords, projects, users } from "@/database/schema/index.js";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/uni";
const { pool, db } = createDb(DATABASE_URL);

const dbReady = await db
  .execute(sql`select 1`)
  .then(
    () => true,
    () => false,
  );

const USER = {
  account_type: "institutional",
  name: "Fah",
  surname: "Saelim",
  email: "e2e-file-r@example.edu",
  organization: "Uni",
  username: "e2e-file-r",
  password: "passw0rd8",
  confirm_password: "passw0rd8",
};
const OTHER = { ...USER, email: "e2e-file-o@example.edu", username: "e2e-file-o" };
const usernames = [USER.username, OTHER.username];

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const fixture = (name: string) => readFile(fileURLToPath(new URL("../fixtures/" + name, import.meta.url)));

describe.skipIf(!dbReady)("files e2e — flow #18", () => {
  let app: INestApplication;
  let token: string;
  let otherToken: string;
  let projectId: string;
  let proposalId: string;

  beforeAll(async () => {
    process.env.JWT_SECRET ??= "e2e-secret";
    const { loadConfig } = await import("@/shared/config/index.js");
    await loadConfig();
    // caption ของ fast path ต้อง deterministic — AI_CLIENT เป็น mock (ไม่ยิง OpenRouter; usage canned 132/call)
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AI_CLIENT)
      .useValue(new MockAiClient())
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await cleanup();

    for (const body of [USER, OTHER]) {
      const signUp = await request(app.getHttpServer()).post("/users").send(body);
      expect(signUp.status).toBe(201);
    }
    token = await issueTestAccessToken(USER.username);

    const created = await request(app.getHttpServer())
      .post("/projects")
      .set("Authorization", `Bearer ${token}`)
      .send({ project_name: "File Test Project" });
    expect(created.status).toBe(201);
    projectId = created.body.project_id;
    expect(projectId).toBeTruthy();
  });

  // Access tokens live 15 minutes (config.toml) and one upload can take longer
  // than that on a CPU-only machine (local embeddings + captions). Every test
  // signs in afresh, so none depends on how long the tests before it took;
  // a test with more than one slow request signs in again in between.
  beforeEach(async () => {
    token = await issueTestAccessToken(USER.username);
    otherToken = await issueTestAccessToken(OTHER.username);
  });

  afterAll(async () => {
    // The app first, so no request still in flight writes after cleanup.
    // Cleanup runs even when tests or setup failed, and its own failure is
    // reported apart from theirs.
    try {
      await app?.close();
      await cleanup();
    } catch (error) {
      console.error("files e2e cleanup failed:", error);
      throw error;
    } finally {
      await pool.end();
    }
  });

  /** Signs in and returns a new access token. Refresh tokens go with the user at cleanup. */
  async function issueTestAccessToken(username: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post("/auth/sessions")
      .send({ username, password: "passw0rd8" });
    expect(response.status).toBe(201);
    expect(response.body.access_token).toBeTruthy();
    return response.body.access_token as string;
  }

  async function cleanup() {
    const ids = (await db.select({ userId: users.userId }).from(users).where(inArray(users.username, usernames))).map((r) => r.userId);
    if (ids.length === 0) return;
    const projectIds = (await db.select({ id: projects.projectId }).from(projects).where(inArray(projects.createdBy, ids))).map((r) => r.id);
    // Children before parents: plans (and their tasks), then file records
    // (chunks cascade) — by project, and anything these users uploaded
    // elsewhere, e.g. a slow upload that landed after a crashed run — then
    // projects, then the users (sessions cascade).
    if (projectIds.length > 0) {
      await db.delete(dmps).where(inArray(dmps.projectId, projectIds));
      await db.delete(fileRecords).where(inArray(fileRecords.projectId, projectIds));
    }
    await db.delete(fileRecords).where(inArray(fileRecords.uploadedBy, ids));
    if (projectIds.length > 0) await db.delete(projects).where(inArray(projects.projectId, projectIds));
    await db.delete(credentials).where(inArray(credentials.username, usernames));
    await db.delete(users).where(inArray(users.userId, ids));
  }

  it("upload — proposal ต้อง .docx ตาม MIME, รับได้และกลายเป็น active proposal", async () => {
    const anon = await request(app.getHttpServer())
      .post(`/projects/${projectId}/files`)
      .field("purpose", "proposal")
      .attach("file", Buffer.from("x"), { filename: "p.docx", contentType: DOCX_MIME });
    expect(anon.status).toBe(401);

    // non-member → 404 (ซ่อนโครงการ)
    const stranger = await request(app.getHttpServer())
      .post(`/projects/${projectId}/files`)
      .set("Authorization", `Bearer ${otherToken}`)
      .field("purpose", "proposal")
      .attach("file", Buffer.from("x"), { filename: "p.docx", contentType: DOCX_MIME });
    expect(stranger.status).toBe(404);

    // MIME ไม่ใช่ .docx → 400
    const notDocx = await request(app.getHttpServer())
      .post(`/projects/${projectId}/files`)
      .set("Authorization", `Bearer ${token}`)
      .field("purpose", "proposal")
      .attach("file", Buffer.from("%PDF-1.4"), { filename: "p.pdf", contentType: "application/pdf" });
    expect(notDocx.status).toBe(400);
    expect(notDocx.body.error.code).toBe("file_type_not_allowed");

    // purpose แปลก → 400
    const badPurpose = await request(app.getHttpServer())
      .post(`/projects/${projectId}/files`)
      .set("Authorization", `Bearer ${token}`)
      .field("purpose", "poster")
      .attach("file", Buffer.from("x"), { filename: "p.docx", contentType: DOCX_MIME });
    expect(badPurpose.status).toBe(400);
    expect(badPurpose.body.error.code).toBe("invalid_purpose");

    const ok = await request(app.getHttpServer())
      .post(`/projects/${projectId}/files`)
      .set("Authorization", `Bearer ${token}`)
      .field("purpose", "proposal")
      .attach("file", await fixture("proposal-sample.docx"), { filename: "proposal.docx", contentType: DOCX_MIME });
    expect(ok.status).toBe(201);
    expect(ok.body.object).toBe("file");
    expect(ok.body.file_type).toBe("docx");
    expect(ok.body.purpose).toBe("proposal");
    expect(ok.body.metadata.byte_size).toBe((await fixture("proposal-sample.docx")).byteLength);
    proposalId = ok.body.file_id;

    // proposal กลายเป็น active ของโครงการ
    const project = await request(app.getHttpServer())
      .get(`/projects/${projectId}`)
      .set("Authorization", `Bearer ${token}`);
    expect(project.status).toBe(200);
    expect(project.body.proposal_file_id).toBe(proposalId);
    expect(project.body.file_count).toBe(1);
  });

  it("download + list + supersede", async () => {
    const download = await request(app.getHttpServer())
      .get(`/files/${proposalId}/content`)
      .set("Authorization", `Bearer ${token}`)
      .responseType("blob");
    expect(download.status).toBe(200);
    expect(download.headers["content-disposition"]).toContain("proposal.docx");
    expect((download.body as Buffer).toString("latin1")).toContain("PK");

    // non-member โหลดไม่ได้
    const stranger = await request(app.getHttpServer())
      .get(`/files/${proposalId}/content`)
      .set("Authorization", `Bearer ${otherToken}`);
    expect(stranger.status).toBe(404);

    // อัปโหลดด้านบน + ด้านล่างช้าบน CPU — sign in ใหม่ก่อน upload ถัดไป
    token = await issueTestAccessToken(USER.username);

    // อัปโหลด proposal ใหม่ — ตัวเกิน superseded
    const v2 = await request(app.getHttpServer())
      .post(`/projects/${projectId}/files`)
      .set("Authorization", `Bearer ${token}`)
      .field("purpose", "proposal")
      .attach("file", await fixture("proposal-sample.docx"), { filename: "proposal-v2.docx", contentType: DOCX_MIME });
    expect(v2.status).toBe(201);

    const list = await request(app.getHttpServer())
      .get("/files")
      .query({ project_id: projectId })
      .set("Authorization", `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body.object).toBe("list");
    expect(list.body.total_count).toBe(2);
    const old = list.body.data.find((f: { file_id: string }) => f.file_id === proposalId);
    expect(old).toBeDefined();
    expect(old.superseded_at).toBeTruthy();
    expect(list.body.data[0].file_id).not.toBe(proposalId); // current มาก่อน superseded

    // project_id ไม่ส่ง → 400; purpose แปลก → 400
    const noProject = await request(app.getHttpServer()).get("/files").set("Authorization", `Bearer ${token}`);
    expect(noProject.status).toBe(400);
    expect(noProject.body.error.code).toBe("project_id_required");
    const badPurpose = await request(app.getHttpServer())
      .get("/files")
      .query({ project_id: projectId, purpose: "poster" })
      .set("Authorization", `Bearer ${token}`);
    expect(badPurpose.status).toBe(400);
    expect(badPurpose.body.error.code).toBe("invalid_purpose");

    return v2.body.file_id as string;
  });

  it("ชื่อไฟล์ UTF-8 (ไทย) — upload ถอด UTF-8 ถูกต้อง, download ใช้ RFC 5987", async () => {
    // supertest attach เข้ารหัส non-ASCII เป็น filename* เอง — ต้องยิง multipart เองเพื่อบังคับ filename= เป็น UTF-8 ดิบ (แบบที่ curl/เบราว์เซอร์ส่ง)
    const THAI = "BF_รายงานผลการรีเทรนโมเดล AI ประจำเดือนตุลาคม ๒๕๖๙.docx";
    const docx = await fixture("proposal-sample.docx");
    const boundary = "e2e-utf8";
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nproposal\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${THAI}"\r\nContent-Type: ${DOCX_MIME}\r\n\r\n`,
      "utf8",
    );
    const body = Buffer.concat([head, docx, Buffer.from(`\r\n--${boundary}--\r\n`, "utf8")]);
    const up = await request(app.getHttpServer())
      .post(`/projects/${projectId}/files`)
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", `multipart/form-data; boundary=${boundary}`)
      .send(body);
    expect(up.status).toBe(201);
    expect(up.body.filename).toBe(THAI); // latin1 default จะได้ "BF_à¸£à¸²à¸¢…"

    const download = await request(app.getHttpServer())
      .get(`/files/${up.body.file_id}/content`)
      .set("Authorization", `Bearer ${token}`);
    expect(download.status).toBe(200);
    const disposition = download.headers["content-disposition"] as string;
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent(THAI)}`);
    expect(disposition).toMatch(/^[\x20-\x7e]+$/); // fallback ASCII-only — ไม่งั้น HTTP parser ปฏิเสธ response
  });

  it("FF2569 fast path — form_parsed true + chunks มี meta; docx ธรรมดา fallback form_parsed false (SPEC ff2569)", async () => {
    // FF fixture → fast path: chunk ระดับ field, meta jsonb ครบทุก chunk
    const ff = await request(app.getHttpServer())
      .post(`/projects/${projectId}/files`)
      .set("Authorization", `Bearer ${token}`)
      .field("purpose", "proposal")
      .attach("file", await fixture("ff2569-proposal.docx"), { filename: "ff2569.docx", contentType: DOCX_MIME });
    expect(ff.status).toBe(201);
    expect(ff.body.form_parsed).toBe(true);

    const ffChunks = await db.select().from(fileChunks).where(eq(fileChunks.fileId, ff.body.file_id)).orderBy(fileChunks.chunkIndex);
    expect(ffChunks.length).toBeGreaterThan(0);
    // meta jsonb มาจาก DB เป็น unknown — กรองด้วย runtime narrowing ก่อนอ่าน field_ids
    const fieldIdsOf = (meta: unknown): string[] => {
      if (meta !== null && typeof meta === "object" && "field_ids" in meta && Array.isArray(meta.field_ids)) {
        return meta.field_ids.filter((id): id is string => typeof id === "string");
      }
      return [];
    };
    for (const c of ffChunks) {
      expect(c.meta).not.toBeNull();
      expect(fieldIdsOf(c.meta).length).toBeGreaterThan(0);
      expect(c.headingPath).not.toBeNull();
    }

    // VLM caption (Task 7/R7): caption และ text อธิบาย (framework_description) อยู่ chunk เดียวของ group s2
    const imgChunk = ffChunks.find((c) => fieldIdsOf(c.meta).includes("research_framework"));
    expect(imgChunk).toBeDefined();
    expect(imgChunk?.headingPath).toBe("ส่วนที่ 2 ข้อมูลโครงการ > รูปภาพ");
    expect(imgChunk?.content).toContain("vlm_caption"); // marker ของ MockAiClient — caption ไหลผ่าน flow จริง
    expect(imgChunk?.content).toContain("Input–Process–Output"); // text อธิบายของ framework_description ใน chunk เดียวกัน

    // usage ของ caption นับโควตาผู้อัปโหลด (ADR-0023) — mock usage คงที่ ceil(50 + (100-20) + 20×0.1) = 132/รูป
    const quotaRows = await db.select({ used: users.aiTokenUsed }).from(users).where(eq(users.username, USER.username));
    expect(quotaRows).toHaveLength(1);
    expect(quotaRows[0].used).toBe(132);

    // อัปโหลดแรกบน CPU อาจนานกว่าอายุ access token — sign in ใหม่ก่อน request ถัดไป
    token = await issueTestAccessToken(USER.username);

    // docx ธรรมดา → fallback generic เดิม + flag false + chunks ไม่มี meta (regression)
    const plain = await request(app.getHttpServer())
      .post(`/projects/${projectId}/files`)
      .set("Authorization", `Bearer ${token}`)
      .field("purpose", "proposal")
      .attach("file", await fixture("proposal-sample.docx"), { filename: "plain.docx", contentType: DOCX_MIME });
    expect(plain.status).toBe(201);
    expect(plain.body.form_parsed).toBe(false);

    const plainChunks = await db.select().from(fileChunks).where(eq(fileChunks.fileId, plain.body.file_id));
    expect(plainChunks.length).toBeGreaterThan(0);
    for (const c of plainChunks) expect(c.meta).toBeNull();
  });

  it("archive + delete + 409 file_in_use", async () => {
    const files = await request(app.getHttpServer())
      .get("/files")
      .query({ project_id: projectId })
      .set("Authorization", `Bearer ${token}`);
    expect(files.status).toBe(200);
    expect(files.body.data).toBeDefined();
    expect(files.body.data.length).toBeGreaterThan(0);
    const v2FileId = files.body.data[0].file_id as string;

    // ลบธรรมดาได้ (ยังไม่เป็น evidence)
    const del = await request(app.getHttpServer())
      .delete(`/files/${v2FileId}`)
      .set("Authorization", `Bearer ${token}`);
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);

    // 404 หลังลบ
    const gone = await request(app.getHttpServer())
      .get(`/files/${v2FileId}/content`)
      .set("Authorization", `Bearer ${token}`);
    expect(gone.status).toBe(404);
    expect(gone.body.error.code).toBe("file_not_found");

    // ทำ active proposal เป็น evidence — ลบไม่ได้ 409 file_in_use, archive ได้
    await db.execute(sql`
      insert into dmps (project_id, title, draft, created_by)
      select ${projectId}, 'DMP', '{}'::jsonb, created_by from projects where project_id = ${projectId}`);
    const dmpRows = (await db.execute(sql`select dmp_id from dmps where project_id = ${projectId}`)).rows;
    expect(dmpRows).toHaveLength(1);
    const dmpId = dmpRows[0].dmp_id as string;
    await db.execute(sql`
      insert into tasks (dmp_id, title, lifecycle_stage, evidence_type, evidence_ref)
      values (${dmpId}, 'T', 'collect', 'file', ${proposalId})`);

    const inUse = await request(app.getHttpServer())
      .delete(`/files/${proposalId}`)
      .set("Authorization", `Bearer ${token}`);
    expect(inUse.status).toBe(409);
    expect(inUse.body.error.code).toBe("file_in_use");

    const archived = await request(app.getHttpServer())
      .post(`/files/${proposalId}/archive`)
      .set("Authorization", `Bearer ${token}`);
    expect(archived.status).toBe(201);
    expect(archived.body.archived_at).toBeTruthy();

    // archived ยังโหลดได้ (evidence ยังอ้างถึง)
    const stillThere = await request(app.getHttpServer())
      .get(`/files/${proposalId}/content`)
      .set("Authorization", `Bearer ${token}`);
    expect(stillThere.status).toBe(200);
  });
});