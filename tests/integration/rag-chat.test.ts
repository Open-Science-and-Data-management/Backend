import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray, sql } from "drizzle-orm";
import { fileChunks, fileRecords, projectMembers, projects, users } from "@/database/schema/index.js";
import request from "supertest";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { AppModule } from "@/app.module.js";
import { createDb } from "@/database/client.js";
import { loadConfig } from "@/shared/config/index.js";
import { AI_CLIENT, type AiClient, type AiCompleteParams, type AiStreamChunk } from "@/shared/ports/ai-client.js";
import type { AiSseEvent } from "@/shared/contracts/envelope.js";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/uni";
const { pool, db } = createDb(DATABASE_URL);

const dbReady = await db
  .execute(sql`select 1`)
  .then(
    () => true,
    () => false,
  );

const usernames = ["rag-chat-a", "rag-chat-b"];
const REGISTER = (username: string) => ({
  account_type: "institutional",
  name: "Rag",
  surname: "Chat",
  email: `${username}@example.edu`,
  organization: "Uni",
  username,
  password: "passw0rd8",
  confirm_password: "passw0rd8",
});

class ScriptedClient implements AiClient {
  calls = 0;
  async *complete(_params: AiCompleteParams): AsyncIterable<AiStreamChunk> {
    this.calls += 1;
    yield { type: "delta", text: "จากเอกสาร: " };
    yield { type: "delta", text: "sampling ทุก 2 สัปดาห์" };
    yield { type: "assistant_message", content: "จากเอกสาร: sampling ทุก 2 สัปดาห์", toolCalls: [] };
    yield { type: "finish", finishReason: "stop", usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120, cachedTokens: 40 } };
  }
}

async function cleanup() {
  const userIds = (await db.select({ userId: users.userId }).from(users).where(inArray(users.username, usernames))).map((r) => r.userId);
  if (userIds.length === 0) return;
  const fileIds = (await db.select({ id: fileRecords.fileId }).from(fileRecords).where(inArray(fileRecords.uploadedBy, userIds))).map((r) => r.id);
  if (fileIds.length > 0) await db.delete(fileChunks).where(inArray(fileChunks.fileId, fileIds));
  await db.delete(fileRecords).where(inArray(fileRecords.uploadedBy, userIds));
  await db.delete(projects).where(inArray(projects.createdBy, userIds));
  await db.execute(sql`delete from ai_thread_entries where owner_id in (${sql.join(userIds.map((id) => sql`${id}`), sql`, `)})`);
  await db.execute(sql`delete from idempotency_keys where user_id in (${sql.join(userIds.map((id) => sql`${id}`), sql`, `)})`);
  await db.delete(users).where(inArray(users.username, usernames));
}

function parseSse(text: string): AiSseEvent[] {
  return text
    .split("\n\n")
    .filter((frame) => frame.startsWith("event: "))
    .map((frame) => JSON.parse(frame.slice(frame.indexOf("data: ") + 6)) as AiSseEvent);
}

describe.skipIf(!dbReady)("rag-chat (integration)", () => {
  let app: INestApplication;
  let scripted: ScriptedClient;
  let ownerToken: string;
  let otherToken: string;
  let projectId: string;
  let fileId: string;
  let userId: string;

  const chat = (token: string, pid: string, key: string, body: object) =>
    request(app.getHttpServer())
      .post(`/projects/${pid}/ai/chat`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", key)
      .send(body);

  beforeAll(async () => {
    process.env.JWT_SECRET ??= "rag-chat-secret";
    await loadConfig();
    scripted = new ScriptedClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AI_CLIENT)
      .useValue(scripted)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();

    await cleanup();

    for (const u of usernames) await request(app.getHttpServer()).post("/users").send(REGISTER(u));
    const tokenOf = async (username: string) =>
      (await request(app.getHttpServer()).post("/auth/sessions").send({ username, password: "passw0rd8" })).body.access_token;
    ownerToken = await tokenOf("rag-chat-a");
    otherToken = await tokenOf("rag-chat-b");
    userId = (await db.select({ userId: users.userId }).from(users).where(inArray(users.username, ["rag-chat-a"]))).at(0)?.userId ?? "";

    projectId = (
      await request(app.getHttpServer()).post("/projects").set("Authorization", `Bearer ${ownerToken}`).send({ project_name: "RAG chat e2e", plan_mode: "institutional" })
    ).body.project_id;
    const chiefId = (await db.select({ userId: users.userId }).from(users).where(inArray(users.username, ["rag-chat-b"]))).at(0)?.userId;
    if (chiefId === undefined) throw new Error("chief seed failed");
    await db.insert(projectMembers).values({ projectId, userId: chiefId, projectRole: "chief" });

    fileId = crypto.randomUUID();
    await db.insert(fileRecords).values({
      fileId,
      projectId,
      uploadedBy: userId,
      filename: "protocol.docx",
      fileType: "docx",
      purpose: "task_deliverable",
      byteSize: 10,
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      storagePath: `seed/${fileId}`,
    });
    await db.insert(fileChunks).values([
      { fileId, chunkIndex: 0, content: "โปรโตคอลการเก็บตัวอย่าง: sampling ทุก 2 สัปดาห์ ที่ความลึก 30 ซม.", headingPath: "วิธีการ", embedding: null, embeddingModel: "stale" },
      { fileId, chunkIndex: 1, content: "การวิเคราะห์ข้อมูลใช้ ANOVA ประกอบการทดสอบหลัง", headingPath: "ผลลัพธ์", embedding: null, embeddingModel: "stale" },
    ]);
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    await pool.end();
  });

  it("owner แชท → SSE delta* + done มี entry_id/project_id/usage/sources จาก chunks จริง", async () => {
    const before = scripted.calls;
    const res = await chat(ownerToken, projectId, "rc-key-1", { message: "sampling บ่อยแค่ไหน" });
    expect(res.status).toBe(200);
    const events = parseSse(res.text);
    expect(
      events
        .filter((e): e is Extract<AiSseEvent, { event: "delta" }> => e.event === "delta")
        .map((e) => e.text)
        .join(""),
    ).toContain("sampling");
    const done = events.at(-1);
    expect(done?.event).toBe("done");
    if (done?.event === "done") {
      expect(done.entry_id).toBeDefined();
      expect(done.project_id).toBe(projectId);
      expect(done.usage?.total_tokens).toBe(120);
      expect(done.sources).toBeDefined();
      expect(done.sources?.some((s) => s.file_id === fileId && s.filename === "protocol.docx")).toBe(true);
      expect(done.sources?.every((s) => typeof s.score === "number" && s.heading_path !== undefined)).toBe(true);
    }
    expect(scripted.calls).toBe(before + 1);
    const thread = await request(app.getHttpServer())
      .get(`/projects/${projectId}/ai/thread`)
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(thread.status).toBe(200);
    expect(thread.body.data.map((e: { kind: string }) => e.kind)).toEqual(["user", "assistant", "event"]);
    expect(thread.body.data.every((e: { project_id: string }) => e.project_id === projectId)).toBe(true);
  }, 300_000);

  it("file_ids filter → เฉพาะไฟล์นั้น; file_ids นอก project → 404", async () => {
    const foreign = crypto.randomUUID();
    const res = await chat(ownerToken, projectId, "rc-key-2", { message: "q", file_ids: [fileId] });
    expect(res.status).toBe(200);
    if (res.status === 200) {
      const done = parseSse(res.text).at(-1);
      if (done?.event === "done") expect(done.sources?.every((s) => s.file_id === fileId)).toBe(true);
    }
    const bad = await chat(ownerToken, projectId, "rc-key-3", { message: "q", file_ids: [foreign] });
    expect(bad.status).toBe(404);
    expect(bad.body.error?.code ?? bad.body.code).toBe("file_not_found");
  }, 300_000);

  it("member (chief) แชทได้; non-member 403; admin 403", async () => {
    const chief = await chat(otherToken, projectId, "rc-key-4", { message: "สวัสดี" });
    expect(chief.status).toBe(200);

    await request(app.getHttpServer()).post("/users").send(REGISTER("rag-chat-c"));
    usernames.push("rag-chat-c");
    const login = async (username: string) =>
      (await request(app.getHttpServer()).post("/auth/sessions").send({ username, password: "passw0rd8" })).body.access_token as string;
    const stranger = await chat(await login("rag-chat-c"), projectId, "rc-key-5", { message: "x" });
    expect(stranger.status).toBe(404);

    await db.execute(sql`update users set role = 'admin' where username = 'rag-chat-c'`);
    const admin = await chat(await login("rag-chat-c"), projectId, "rc-key-6", { message: "x" });
    expect(admin.status).toBe(403);
  }, 300_000);

  it("replay: key เดิม + snapshot → events ชุดเดิม ไม่เรียกโมเดลซ้ำ ไม่ charge ซ้ำ", async () => {
    const res1 = await chat(ownerToken, projectId, "rc-key-7", { message: "โควตา" });
    expect(res1.status).toBe(200);
    const callsAfterFirst = scripted.calls;
    const res2 = await chat(ownerToken, projectId, "rc-key-7", { message: "โควตา" });
    expect(res2.status).toBe(200);
    expect(parseSse(res2.text)).toEqual(parseSse(res1.text));
    expect(scripted.calls).toBe(callsAfterFirst);
  }, 300_000);

  it("quota หมด → 429 quota_exceeded", async () => {
    await db.execute(sql`update users set ai_token_limit = 5000, ai_token_used = 5000 where username = 'rag-chat-a'`);
    const res = await chat(ownerToken, projectId, "rc-key-8", { message: "ยังไงก็ได้" });
    expect(res.status).toBe(429);
    expect(res.body.error?.code ?? res.body.code).toBe("quota_exceeded");
    await db.execute(sql`update users set ai_token_used = 0 where username = 'rag-chat-a'`);
  }, 300_000);

  it("GET sources → ลิสต์ไฟล์ที่มี chunk (purpose task_deliverable, chunk_count ถูก)", async () => {
    const res = await request(app.getHttpServer())
      .get(`/projects/${projectId}/ai/sources`)
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(res.status).toBe(200);
    expect(res.body.object).toBe("list");
    const row = res.body.data.find((s: { file_id: string }) => s.file_id === fileId);
    expect(row).toBeDefined();
    expect(row.chunk_count).toBe(2);
    expect(row.purpose).toBe("task_deliverable");
    const strangerToken = (
      await request(app.getHttpServer()).post("/auth/sessions").send({ username: "rag-chat-c", password: "passw0rd8" })
    ).body.access_token;
    const stranger = await request(app.getHttpServer())
      .get(`/projects/${projectId}/ai/sources`)
      .set("Authorization", `Bearer ${strangerToken}`);
    expect(stranger.status).toBe(403);
  }, 120_000);

  it("thread matrix: user อื่นมองไม่เห็น, PUT decision, DELETE clear", async () => {
    const ownerThread = await request(app.getHttpServer()).get(`/projects/${projectId}/ai/thread`).set("Authorization", `Bearer ${ownerToken}`);
    expect(ownerThread.body.data.length).toBeGreaterThan(0);

    const chiefThread = await request(app.getHttpServer()).get(`/projects/${projectId}/ai/thread`).set("Authorization", `Bearer ${otherToken}`);
    const ownerIds = new Set(ownerThread.body.data.map((e: { entry_id: string }) => e.entry_id));
    expect(chiefThread.body.data.every((e: { entry_id: string }) => !ownerIds.has(e.entry_id))).toBe(true);

    const assistant = ownerThread.body.data.find((e: { kind: string }) => e.kind === "assistant");
    const put = await request(app.getHttpServer())
      .put(`/projects/${projectId}/ai/thread/${assistant.entry_id}`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ status: "accepted" });
    expect(put.status).toBeLessThan(300);
    expect(put.body.decision).toBe("accepted");
    const again = await request(app.getHttpServer())
      .put(`/projects/${projectId}/ai/thread/${assistant.entry_id}`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ status: "rejected" });
    expect(again.status).toBe(409);

    const foreignPut = await request(app.getHttpServer())
      .put(`/projects/${projectId}/ai/thread/${assistant.entry_id}`)
      .set("Authorization", `Bearer ${otherToken}`)
      .send({ status: "rejected" });
    expect(foreignPut.status).toBe(404);

    const cleared = await request(app.getHttpServer()).post(`/projects/${projectId}/ai/thread/clear`).set("Authorization", `Bearer ${ownerToken}`);
    expect(cleared.status).toBeLessThan(300);
    expect(cleared.body.object).toBe("ai_thread");
    const after = await request(app.getHttpServer()).get(`/projects/${projectId}/ai/thread`).set("Authorization", `Bearer ${ownerToken}`);
    expect(after.body.data.some((e: { kind: string; decision: string | null }) => e.kind === "assistant" && e.decision === "accepted")).toBe(true);
    expect(after.body.data.some((e: { kind: string }) => e.kind === "user")).toBe(false);
  }, 120_000);
});
