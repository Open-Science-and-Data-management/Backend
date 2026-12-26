// integration — SPEC-rag-chat Task 1: project-scoped thread entries
// ตรวจ: insert/list/find/setDecision/clearThread ผูก (owner, project_id),
//       ไม่ปนกับ thread ของ project อื่น, check-constraint รับ content ใหม่
//       (user `{text}`, assistant `{action:"rag_chat", text, sources}`)
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { loadConfig } from "@/shared/config/index.js";
import { createDb } from "@/database/client.js";
import { projects } from "@/database/schema/index.js";
import * as aiRepo from "@/features/ai/ai.repository.js";
import * as usersRepo from "@/features/users/users.repository.js";
import { registrationSchema } from "@/shared/contracts/registration.js";
import { hashPassword } from "@/features/users/argon2.js";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/uni";
const { pool, db } = createDb(DATABASE_URL);

const dbReady = await db
  .execute(sql`select 1`)
  .then(
    () => true,
    () => false,
  );

const USERNAME = "ai-thread-proj";

describe.skipIf(!dbReady)("ai thread entries project-scoped (integration)", () => {
  let userId: string;
  let projectA: string;
  let projectB: string;

  beforeAll(async () => {
    await loadConfig();
    await db.execute(sql`delete from projects where created_by in (select user_id from users where username = ${USERNAME})`);
    await db.execute(sql`delete from ai_thread_entries where owner_id in (select user_id from users where username = ${USERNAME})`);
    await db.execute(sql`delete from credentials where username = ${USERNAME}`);
    await db.execute(sql`delete from users where username = ${USERNAME}`);

    const input = registrationSchema.parse({
      account_type: "institutional",
      name: "Thread",
      surname: "Proj",
      email: `${USERNAME}@example.edu`,
      organization: "Uni",
      username: USERNAME,
      password: "passw0rd8",
      confirm_password: "passw0rd8",
    });
    userId = (await usersRepo.register(db, input, await hashPassword(input.password))).userId;
    const projs = await db
      .insert(projects)
      .values([{ projectName: "proj-a", createdBy: userId }, { projectName: "proj-b", createdBy: userId }])
      .returning({ id: projects.projectId });
    projectA = projs[0].id;
    projectB = projs[1].id;
  });

  afterAll(async () => {
    await db.execute(sql`delete from projects where created_by = ${userId}`);
    await pool.end();
  });

  it("insert + list ผูก (owner, project) และ content ผ่าน check constraint", async () => {
    await aiRepo.insertEntryProject(db, { projectId: projectA, ownerId: userId, kind: "user", content: { text: "สรุปบทที่ 1" } });
    await aiRepo.insertEntryProject(db, {
      projectId: projectA,
      ownerId: userId,
      kind: "assistant",
      content: { action: "rag_chat", text: "คำตอบ", sources: [{ file_id: "00000000-0000-0000-0000-000000000000", filename: "f.pdf", heading_path: ["บทที่ 1"], score: 0.9123 }] },
    });

    const { data, has_more } = await aiRepo.listEntriesProject(db, userId, projectA, {});
    expect(data).toHaveLength(2);
    expect(has_more).toBe(false);
    expect(data[0].kind).toBe("user");
    expect(data[1].content).toMatchObject({ action: "rag_chat", text: "คำตอบ" });
    expect(data[1].entry_id).toBeDefined();
    expect(data[1].project_id).toBe(projectA);
  });

  it("thread ของ project A ไม่ปน project B", async () => {
    const b = await aiRepo.listEntriesProject(db, userId, projectB, {});
    expect(b.data).toHaveLength(0);
  });

  it("setDecision อัปเดตเฉพาะ assistant entry ของ (owner, entry)", async () => {
    const { data } = await aiRepo.listEntriesProject(db, userId, projectA, {});
    const assistant = data.find((e) => e.kind === "assistant");
    expect(assistant).toBeDefined();
    const row = await aiRepo.setDecisionProject(db, userId, assistant?.entry_id ?? "", "accepted");
    expect(row?.decision).toBe("accepted");
  });

  it("findEntry คืน null เมื่อ owner ไม่ตรง", async () => {
    const { data } = await aiRepo.listEntriesProject(db, userId, projectA, {});
    expect(await aiRepo.findEntryProject(db, "00000000-0000-0000-0000-000000000001", data[0].entry_id)).toBeNull();
    expect(await aiRepo.findEntryProject(db, userId, data[0].entry_id)).not.toBeNull();
  });

  it("clearThread ซ่อน non-event ที่ไม่ใช่ accepted และ event ยังอยู่", async () => {
    await aiRepo.insertEntryProject(db, {
      projectId: projectA,
      ownerId: userId,
      kind: "event",
      content: { action: "rag_chat", usage: { input_tokens: 1, output_tokens: 1, cached_input_tokens: 0, total_tokens: 2 } },
    });
    const result = await aiRepo.clearThreadProject(db, userId, projectA);
    expect(result.hidden).toBe(1); // user เท่านั้น — assistant โดน accepted ไว้จากเคส setDecision, event ไม่ซ่อน
    const after = await aiRepo.listEntriesProject(db, userId, projectA, {});
    expect(after.data.every((e) => e.kind !== "user")).toBe(true);
    expect(after.data.some((e) => e.kind === "assistant" && e.decision === "accepted")).toBe(true);
    expect(after.data.some((e) => e.kind === "event")).toBe(true);
  });
});
