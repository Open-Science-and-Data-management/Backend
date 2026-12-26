import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import { dmps, fileChunks, fileRecords, projects, users } from "@/database/schema/index.js";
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

const usernames = ["analyze-shot-a"];
const REGISTER = (username: string) => ({
  account_type: "institutional",
  name: "Analyze",
  surname: "Shot",
  email: `${username}@example.edu`,
  organization: "Uni",
  username,
  password: "passw0rd8",
  confirm_password: "passw0rd8",
});

const GOOD_DRAFT =
  '{"title":"ชุดข้อมูลความต้านทานความเครียดของข้าว","description":"ศึกษาความต้านทานความเครียด","language":"th","begin_date":"2026-01-01","end_date":"2027-12-31","ethical_issues_exist":false,"contributor":[{"name":"สมชาย ใจดี","role":"contact","email":"somchai@example.ac.th"}],"dataset":[{"title":"ข้อมูลจีโนมข้าวดิบ","type":"raw","access":"closed","personal_data":"unknown","sensitive_data":"unknown","protection_level":"ยังไม่ระบุ","security_classification_level":"ยังไม่ระบุ"}]}';

class ScriptedClient implements AiClient {
  calls = 0;
  responses: (() => AiStreamChunk[])[] = [];
  lastParams: AiCompleteParams | null = null;
  async *complete(params: AiCompleteParams): AsyncIterable<AiStreamChunk> {
    this.calls += 1;
    this.lastParams = params;
    const chunks = this.responses.length > 0 ? this.responses.shift() : () => [];
    const produced = (chunks ?? (() => []))();
    for (const chunk of produced) yield chunk;
  }
}

const finish = (usage: AiStreamChunk extends never ? never : { promptTokens: number; completionTokens: number; totalTokens: number; cachedTokens: number } | null): AiStreamChunk[] => [
  { type: "finish", finishReason: "stop", usage },
];
const jsonAnswer = (text: string): AiStreamChunk[] => [
  { type: "delta", text },
  { type: "assistant_message", content: text},
  ...finish({ promptTokens: 900, completionTokens: 700, totalTokens: 1600, cachedTokens: 100 }),
];

async function cleanup() {
  const userIds = (await db.select({ userId: users.userId }).from(users).where(inArray(users.username, usernames))).map((r) => r.userId);
  if (userIds.length === 0) return;
  const fileIds = (await db.select({ id: fileRecords.fileId }).from(fileRecords).where(inArray(fileRecords.uploadedBy, userIds))).map((r) => r.id);
  if (fileIds.length > 0) await db.delete(fileChunks).where(inArray(fileChunks.fileId, fileIds));
  await db.delete(fileRecords).where(inArray(fileRecords.uploadedBy, userIds));
  await db.execute(sql`delete from dmps where created_by in (${sql.join(userIds.map((id) => sql`${id}`), sql`, `)})`);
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

describe.skipIf(!dbReady)("ai-analyze-shot (integration)", () => {
  let app: INestApplication;
  let scripted: ScriptedClient;
  let ownerToken: string;
  let projectId: string;
  let fileId: string;
  let userId: string;

  const analyze = (token: string, key: string, body: object) =>
    request(app.getHttpServer())
      .post("/ai/analyze-proposal")
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", key)
      .send(body);

  beforeAll(async () => {
    process.env.JWT_SECRET ??= "analyze-shot-secret";
    await loadConfig();
    scripted = new ScriptedClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AI_CLIENT)
      .useValue(scripted)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();

    await cleanup();

    await request(app.getHttpServer()).post("/users").send(REGISTER("analyze-shot-a"));
    ownerToken = (
      await request(app.getHttpServer()).post("/auth/sessions").send({ username: "analyze-shot-a", password: "passw0rd8" })
    ).body.access_token;
    userId = (await db.select({ userId: users.userId }).from(users).where(inArray(users.username, usernames))).at(0)?.userId ?? "";

    projectId = (
      await request(app.getHttpServer())
        .post("/projects")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({ project_name: "Analyze shot", plan_mode: "institutional" })
    ).body.project_id;

    fileId = crypto.randomUUID();
    await db.insert(fileRecords).values({
      fileId,
      projectId,
      uploadedBy: userId,
      filename: "proposal.pdf",
      fileType: "pdf",
      purpose: "proposal",
      byteSize: 10,
      mimeType: "application/pdf",
      storagePath: `seed/${fileId}`,
    });
    await db.insert(fileChunks).values([
      { fileId, chunkIndex: 0, content: "ชื่อโครงการ: ชุดข้อมูลความต้านทานความเครียดของข้าว หัวหน้าโครงการ: สมชาย ใจดี", headingPath: "ส่วนที่ 1", embedding: null, embeddingModel: "stale" },
      { fileId, chunkIndex: 1, content: "ระยะเวลาโครงการ 1 มกราคม 2569 ถึง 31 ธันวาคม 2570 งบประมาณ 1,200,000 บาท", headingPath: "ส่วนที่ 3", embedding: null, embeddingModel: "stale" },
    ]);
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    await pool.end();
  });

  it("happy path: status → delta* → proposal → done{dmp_id}; draft + revision+1 + title ถูกเขียน; context คือ proposal เต็ม", async () => {
    scripted.responses = [() => jsonAnswer(GOOD_DRAFT)];
    const before = scripted.calls;
    const res = await analyze(ownerToken, "as-key-1", { project_id: projectId, file_id: fileId });
    expect(res.status).toBe(200);
    const events = parseSse(res.text);
    expect(events[0]).toMatchObject({ event: "status" });
    const proposal = events.find((e) => e.event === "proposal");
    expect(proposal).toMatchObject({ proposal: { title: "ชุดข้อมูลความต้านทานความเครียดของข้าว" } });
    const done = events.at(-1);
    expect(done?.event).toBe("done");
    if (done?.event === "done") expect(done.dmp_id).toBeTruthy();
    expect(scripted.calls).toBe(before + 1);
    expect(scripted.lastParams?.action).toBe("analyze_proposal");

    const dmpId = done?.event === "done" && typeof done.dmp_id === "string" ? done.dmp_id : "";
    const row = (await db.select().from(dmps).where(eq(dmps.dmpId, dmpId))).at(0);
    expect(row?.title).toBe("ชุดข้อมูลความต้านทานความเครียดของข้าว");
    expect(row?.draftRevision).toBe(1);
    expect((row?.draft as { title?: string }).title).toBe("ชุดข้อมูลความต้านทานความเครียดของข้าว");

    const thread = await request(app.getHttpServer()).get(`/projects/${projectId}/ai/thread`).set("Authorization", `Bearer ${ownerToken}`);
    const eventEntry = (thread.body.data as { kind: string; content: { action?: string } }[]).find((e) => e.kind === "event");
    expect(eventEntry?.content.action).toBe("analyze-proposal");

    const quota = await request(app.getHttpServer()).get("/ai/quota").set("Authorization", `Bearer ${ownerToken}`);
    expect(quota.body.used).toBe(1510);
  }, 120_000);

  it("ไม่ส่ง dmp_id → auto-create; โมเดลคืนขยะ → error + DMP โดนลบ; usage ยังถูก charge", async () => {
    scripted.responses = [() => jsonAnswer("ตอบธรรมดา ไม่ใช่ JSON")];
    const beforeCount = (await db.select().from(dmps).where(sql`created_by = ${userId}`)).length;
    const res = await analyze(ownerToken, "as-key-2", { project_id: projectId, file_id: fileId });
    expect(res.status).toBe(200);
    const events = parseSse(res.text);
    expect(events.some((e) => e.event === "proposal")).toBe(false);
    expect(events.at(-1)).toMatchObject({ event: "error", code: "ai_provider_error" });
    const afterCount = (await db.select().from(dmps).where(sql`created_by = ${userId}`)).length;
    expect(afterCount).toBe(beforeCount);
    const quota = await request(app.getHttpServer()).get("/ai/quota").set("Authorization", `Bearer ${ownerToken}`);
    expect(quota.body.used).toBe(3020);
  }, 120_000);

  it("finish_reason ผิด → ai_provider_error อธิบาย finish_reason", async () => {
    scripted.responses = [
      () => [
        { type: "assistant_message", content: GOOD_DRAFT},
        { type: "finish", finishReason: "error", usage: null },
      ],
    ];
    const res = await analyze(ownerToken, "as-key-3", { project_id: projectId, file_id: fileId });
    const events = parseSse(res.text);
    expect(events.at(-1)).toMatchObject({ event: "error", code: "ai_provider_error" });
    expect(JSON.stringify(events.at(-1))).toContain("finish_reason");
  }, 120_000);

  it("proposal > 100k chars → 422 proposal_too_long; chunks ว่าง → 422 proposal_unreadable", async () => {
    await db.insert(fileChunks).values({
      fileId,
      chunkIndex: 9,
      content: "ก".repeat(100_001),
      headingPath: "ส่วนที่ 9",
      embedding: null,
      embeddingModel: "stale",
    });
    const tooLong = await analyze(ownerToken, "as-key-4a", { project_id: projectId, file_id: fileId });
    expect(tooLong.status).toBe(422);
    expect(tooLong.body.error.code).toBe("proposal_too_long");
    await db.delete(fileChunks).where(eq(fileChunks.chunkIndex, 9));

    await db.delete(fileChunks).where(eq(fileChunks.fileId, fileId));
    const unreadable = await analyze(ownerToken, "as-key-4b", { project_id: projectId, file_id: fileId });
    expect(unreadable.status).toBe(422);
    expect(unreadable.body.error.code).toBe("proposal_unreadable");
    await db.insert(fileChunks).values([
      { fileId, chunkIndex: 0, content: "ชื่อโครงการ: ชุดข้อมูลความต้านทานความเครียดของข้าว", headingPath: "ส่วนที่ 1", embedding: null, embeddingModel: "stale" },
    ]);
  }, 120_000);

  it("replay: key เดิม → events ชุดเดิม โมเดลไม่ถูกเรียกซ้ำ ไม่ charge ซ้ำ", async () => {
    scripted.responses = [() => jsonAnswer(GOOD_DRAFT)];
    const first = await analyze(ownerToken, "as-key-5", { project_id: projectId, file_id: fileId });
    const callsAfterFirst = scripted.calls;
    const second = await analyze(ownerToken, "as-key-5", { project_id: projectId, file_id: fileId });
    const firstEvents = parseSse(first.text);
    const secondEvents = parseSse(second.text);
    expect(secondEvents.map((e) => e.event)).toEqual(firstEvents.map((e) => e.event));
    const firstDone = firstEvents.at(-1);
    const firstDmpId = firstDone?.event === "done" && typeof firstDone.dmp_id === "string" ? firstDone.dmp_id : "";
    expect(secondEvents.at(-1)).toMatchObject({ event: "done", dmp_id: firstDmpId });
    expect(scripted.calls).toBe(callsAfterFirst);
    const quota = await request(app.getHttpServer()).get("/ai/quota").set("Authorization", `Bearer ${ownerToken}`);
    expect(quota.body.used).toBe(4530);
  }, 120_000);

  it("file ผิด purpose / นอก project → 404 file_not_found; quota หมด → 429", async () => {
    await db.insert(fileRecords).values({
      fileId: crypto.randomUUID(),
      projectId,
      uploadedBy: userId,
      filename: "other.docx",
      fileType: "docx",
      purpose: "task_deliverable",
      byteSize: 5,
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      storagePath: "seed/other",
    });
    const wrongFile = (await db.select({ id: fileRecords.fileId }).from(fileRecords).where(eq(fileRecords.purpose, "task_deliverable"))).at(0)?.id ?? "";
    const res = await analyze(ownerToken, "as-key-6a", { project_id: projectId, file_id: wrongFile });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("file_not_found");

    await db.execute(sql`update users set ai_token_limit = 4800, ai_token_used = 4800 where username = 'analyze-shot-a'`);
    scripted.responses = [() => jsonAnswer(GOOD_DRAFT)];
    const out = await analyze(ownerToken, "as-key-6b", { project_id: projectId, file_id: fileId });
    expect(out.status).toBe(429);
    expect(out.body.error.code).toBe("quota_exceeded");
    await db.execute(sql`update users set ai_token_limit = 0, ai_token_used = 4800 where username = 'analyze-shot-a'`);
  }, 120_000);
});
