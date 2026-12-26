// integration — golden QA (chunking v2): retrieval วัด hit@5/MRR บน fixture FF2569 จริง
// ผ่าน FilesService.retrieve เดิม (flat top-k, ADR-0025); ground truth ตัดสิน content-level —
// rank chunk ที่ content มี marker string จาก fixture (SPEC-chunking-v2: ไม่พึ่ง template/heading_path);
// AI_CLIENT เป็น mock เพราะ caption ต้อง deterministic
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { loadConfig } from "@/shared/config/index.js";
import { createDb } from "@/database/client.js";
import { fileRecords, projects } from "@/database/schema/index.js";
import { AppModule } from "@/app.module.js";
import { FilesService } from "@/features/files/files.service.js";
import { AI_CLIENT } from "@/shared/ports/ai-provider.js";
import { createMockModelFactory } from "@/shared/adapters/mock-ai/mock-language-model.js";
import { registrationSchema } from "@/shared/contracts/registration.js";
import * as usersRepo from "@/features/users/users.repository.js";
import { hashPassword } from "@/features/users/argon2.js";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/uni";
const { pool, db } = createDb(DATABASE_URL);

const dbReady = await db
  .execute(sql`select 1`)
  .then(
    () => true,
    () => false,
  );

const USERNAME = "golden-aran";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const fixture = (name: string) => readFile(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)));

// marker = ข้อความใน fixture ที่เป็นคำตอบ/หัวข้อของคำถาม (ดึงจากเนื้อหาจริงในเอกสาร)
const GOLDEN: { q: string; marker: string }[] = [
  // หัวฟอร์ม
  { q: "โครงการนี้ขอรับทุนประเภทใด Fundamental Fund คืออะไร", marker: "แบบฟอร์มข้อเสนอโครงการวิจัยและนวัตกรรม" },
  { q: "โครงการใช้ปีงบประมาณปีใด", marker: "ปีงบประมาณ 2569" },
  { q: "ทุนนี้จัดสรรงบประมาณจากกองทุนหรือหน่วยงานส่งเสริมวิจัยและนวัตกรรมใด", marker: "กองทุนส่งเสริมวิทยาศาสตร์ วิจัยและนวัตกรรม" },
  // ส่วนที่ 1 ข้อมูลทั่วไป
  { q: "ชื่อโครงการวิจัยภาษาไทยเขียนว่าอะไร", marker: "บูรณาการเทคโนโลดิจิตอลเพื่อยกระดับสู่นวัตกรรมหลังการเก็บเกี่ยว" },
  { q: "ชื่อโครงการภาษาอังกฤษคืออะไร", marker: "Integrating Digital Technologies" },
  { q: "โครงการนี้อยู่ภายใต้แผนงานใด การพัฒนาวิทยาศาสตร์เทคโนโลยีใช่หรือไม่", marker: "การวิจัยพื้นฐาน (Basic research)" },
  { q: "โครงการนี้เป็นการวิจัยประยุกต์หรือการวิจัยพื้นฐาน", marker: "การวิจัยพื้นฐาน (Basic Research)" },
  { q: "ได้ยื่นขอรับการพิจารณาเป็นโครงการสำคัญตามยุทธศาสตร์ชาติหรือไม่", marker: "ได้ยื่นขอรับการพิจารณาเป็นโครงการสำคัญ" },
  { q: "โครงการนี้เป็นโครงการใหม่หรือโครงการต่อเนื่องจากปีก่อน", marker: "โครงการใหม่ ที่เริ่มดำเนินการในปีที่เสนอขอ" },
  { q: "คำสำคัญภาษาไทยของโครงการมีอะไรบ้าง", marker: "คอมพิวเตอร์วิทัศน์ การจัดการองค์ความรู้" },
  { q: "คำสำคัญภาษาอังกฤษ keywords ของโครงการมีอะไรบ้าง", marker: "Computer Vision, Distributed System" },
  { q: "โครงการจัดอยู่สาขา OECD หมวดใด วิศวกรรมและเทคโนโลยีใช่หรือไม่", marker: "สาขา OECD หลัก" },
  { q: "หัวหน้าโครงการคือใคร อยู่ภาควิชาอะไร", marker: "รายละเอียดของคณะผู้วิจัย" },
  { q: "ผู้ร่วมวิจัยที่เป็นหัวหน้ากิจกรรมย่อยที่ 2 มีใคร", marker: "ชื่อ-สกุล" },
  { q: "ผลการดำเนินงานที่ผ่านมาของโครงการต่อเนื่องเทียบแผนได้ร้อยละเท่าไร", marker: "ผลการดำเนินงานเทียบกับแผนที่ตั้งไว้" },
  // ส่วนที่ 2 ข้อมูลโครงการ
  { q: "บทสรุปข้อเสนอโครงการพูดถึงอะไร", marker: "โครงการนี้มีแนวคิดในการบูรณาการเทคโนโลยีดิจิตอล" },
  { q: "หลักการและเหตุผลคืออะไร ปัญหาเศรษฐกิจภาคการเกษตรของไทยเป็นอย่างไร", marker: "เศรษฐกิจพึ่งพาภาคการเกษตร" },
  { q: "วัตถุประสงค์ของโครงการมีอะไรบ้าง", marker: "เพื่อพัฒนาองค์ความรู้และโครงสร้างพื้นฐาน" },
  { q: "คำอธิบายกรอบการวิจัย Input Process Output คืออะไร", marker: "กรอบการวิจัย/พัฒนา" },
  { q: "กิจกรรมย่อยที่ 1 มีแนวคิดการตรวจสอบคุณภาพผลิตผลเกษตรอย่างไร", marker: "ไม่ทำลายตัวอย่างด้วยคอมพิวเตอร์วิทัศน์" },
  { q: "สมมติฐานของกิจกรรมย่อยที่ 1 ว่าอย่างไร", marker: "ประเมินคุณภาพทางกายภาพ" },
  { q: "กิจกรรมย่อยที่ 1 ใช้การเรียนรู้ของเครื่อง machine learning ทฤษฎีใดบ้าง", marker: "การเรียนรู้ของเครื่อง (Machine Learning) คือสาขา" },
  { q: "เอกสารอ้างอิงเรื่อง computer vision ใน precision agriculture มีงานไหน", marker: "Applications of Computer Vision in Precision Agriculture" },
  { q: "กิจกรรมย่อยที่ 2 สร้างแพลตฟอร์มจัดการองค์ความรู้แบบใด", marker: "สร้างแพลตฟอร์มจัดการองค์ความรู้" },
  { q: "ทบทวนวรรณกรรมของกิจกรรมย่อยที่ 2 ครอบคลุม knowledge graph และ chatbot หรือไม่", marker: "กราฟความรู้ (Knowledge Graph)" },
  { q: "กิจกรรมย่อยที่ 3 เกี่ยวกับระบบกระจายข้อมูลแบบไร้ศูนย์กลางอย่างไร", marker: "สถาปัตยกรรมระบบคอมพิวเตอร์ขนาดใหญ่แบบไร้ศูนย์กลาง" },
  { q: "เอกสารอ้างอิงเรื่อง distributed systems topologies เป็นของใคร", marker: "Distributed Systems Topologies" },
  { q: "ระเบียบวิธีวิจัยมีขั้นตอนการดำเนินงานอย่างไร", marker: "ระเบียบวิธีวิจัยและวิธีการดำเนินการวิจัย" },
  { q: "ผลผลิตสุดท้ายเมื่อสิ้นสุดโครงการคืออะไร มีบทความวิจัยกี่บทความ", marker: "Citation Impact" },
  { q: "โครงการดำเนินการกี่ปีงบประมาณ เป้าหมายรายปีเป็นอย่างไร", marker: "ดำเนินการ 1 ปีงบประมาณ" },
  // ส่วนที่ 3 แผนงาน
  { q: "แผนการดำเนินงาน Gantt แบ่งกิจกรรมย่อยอย่างไร ร้อยละของกิจกรรมเท่าไร", marker: "แผนการดำเนินงาน" },
  { q: "กิจกรรม 1.3 การสร้างแบบจำลองด้วยเทคนิคการเรียนรู้ของเครื่องดำเนินการเดือนใด", marker: "โดยใช้เทคนิคการเรียนรู้ของเครื่อง" },
  { q: "พื้นที่ทำวิจัยอยู่จังหวัดใด สถานที่ใด", marker: "ประเทศไทย จ.กรุงเทพมหานคร" },
  { q: "พื้นที่ได้รับประโยชน์จากโครงการคือที่ใด", marker: "พื้นที่ได้รับประโยชน์" },
  { q: "มีการจัดซื้อครุภัณฑ์หรือไม่ เหตุผลและความจำเป็นคืออะไร", marker: "ชื่อครุภัณฑ์" },
  { q: "มีหน่วยงานร่วมดำเนินการหรือภาคเอกชนร่วมลงทุนหรือไม่", marker: "หน่วยงานร่วมดำเนินการ" },
  { q: "ระดับความพร้อมเทคโนโลยี TRL ณ ปัจจุบันอยู่ระดับใด", marker: "ระดับความพร้อมทางเทคโนโลยี" },
  { q: "แนวทางการขับเคลื่อนผลงานวิจัยสู่ผลกระทบเชื่อมโยงผู้เชี่ยวชาญอย่างไร", marker: "แนวทางการขับเคลื่อนผลงานวิจัย" },
  // ส่วนที่ 4 ผลผลิต/ผลลัพธ์/ผลกระทบ
  { q: "ผลผลิตที่คาดว่าจะได้รับ output มีอะไรบ้าง", marker: "ผลผลิตที่คาดว่าจะได้รับ (Output)" },
  { q: "ต้นแบบกระบวนการตรวจสอบคุณภาพผลิตผลเกษตรอัจฉริยะคือผลผลิตแบบใด", marker: "กระบวนการในการตรวจสอบคุณภาพผลิตผลเกษตรอัจฉริยะ" },
  { q: "ต้นแบบระบบจัดการองค์ความรู้ด้านคุณภาพผลิตผลเกษตรคืออะไร", marker: "ต้นแบบระบบจัดการองค์ความรู้ด้านคุณภาพผลิตผลเกษตร" },
  { q: "กระบวนการนำผลผลิตไปสู่ผลลัพธ์ outcome มีแผนอย่างไร", marker: "การสร้างผลลัพธ์ที่คาดว่าจะเกิดขึ้น" },
  { q: "ผลกระทบด้านเศรษฐกิจที่คาดว่าจะเกิดขึ้นคืออะไร", marker: "เศรษฐกิจ" },
  { q: "ผลกระทบด้านสังคมและสิ่งแวดล้อมที่คาดว่าจะเกิดขึ้นคืออะไร", marker: "สังคม" },
];

describe.skipIf(!dbReady)("golden QA ff2569 (integration)", () => {
  let app: INestApplication;
  let files: FilesService;
  let projectId: string;
  let userId: string;
  let fileId: string;

  beforeAll(async () => {
    await loadConfig();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AI_CLIENT)
      .useValue(createMockModelFactory())
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    files = moduleRef.get(FilesService);

    await db.execute(sql`delete from file_records where uploaded_by in (select user_id from users where username = ${USERNAME})`);
    await db.execute(sql`delete from projects where created_by in (select user_id from users where username = ${USERNAME})`);
    await db.execute(sql`delete from credentials where username = ${USERNAME}`);
    await db.execute(sql`delete from users where username = ${USERNAME}`);

    const input = registrationSchema.parse({
      account_type: "institutional",
      name: "Aran",
      surname: "Golden",
      email: `${USERNAME}@example.edu`,
      organization: "Uni",
      username: USERNAME,
      password: "passw0rd8",
      confirm_password: "passw0rd8",
    });
    const user = await usersRepo.register(db, input, await hashPassword(input.password));
    userId = user.userId;
    const [project] = await db
      .insert(projects)
      .values({ projectName: "Golden QA", planMode: "institutional", createdBy: userId })
      .returning();
    projectId = project.projectId;
    await db.execute(sql`insert into project_members (project_id, user_id, project_role) values (${projectId}, ${userId}, 'researcher')`);

    const data = await fixture("ff2569-proposal.docx");
    const uploaded = await files.upload(
      { sub: userId, username: USERNAME, role: "researcher" },
      projectId,
      { buffer: data, size: data.byteLength, mimetype: DOCX_MIME, originalname: "ff2569-proposal.docx" },
      "proposal",
    );
    fileId = uploaded.file_id;
  }, 300_000);

  afterAll(async () => {
    await db.execute(sql`delete from file_records where uploaded_by = ${userId}`);
    await db.execute(sql`delete from project_members where project_id = ${projectId}`);
    await db.execute(sql`delete from projects where created_by = ${userId}`);
    await db.execute(sql`delete from credentials where username = ${USERNAME}`);
    await db.execute(sql`delete from users where username = ${USERNAME}`);
    await app.close();
    await pool.end();
  });

  it("fixture FF2569 ingest ผ่าน pipeline เดียว — ตาราง/checkbox เข้า chunks, raw text เก็บ (debug baseline)", async () => {
    const row = (await db.select().from(fileRecords).where(sql`file_id = ${fileId}`)).at(0);
    expect(row?.docxExtractedText).not.toBeNull();
    const chunks = await db.execute(sql`select content from file_chunks where file_id = ${fileId}`);
    const contents = chunks.rows.map((r) => String(r.content));
    expect(contents.length).toBeGreaterThan(0);
    expect(contents.some((c) => c.includes("[x]") || c.includes("[ ]"))).toBe(true);
    expect(contents.some((c) => c.includes("| "))).toBe(true);
    // chunks ที่วัดต่อคือของไฟล์ล่าสุด (proposal เดียวต่อโครงการ — supersede ในตัว)
  });

  // threshold calibrate กับ metric content-level ใหม่ (chunking v2): 44 queries บน fixture FF2569,
  // ทุก marker มีอยู่ใน chunks (ABSENT=0) — misses ที่เหลือเป็น embedding ranking บน near-duplicate ฟอร์ม
  it("golden QA — hit@5 ≥ 0.75 และ MRR ≥ 0.55 วัด content-level (marker string)", async () => {
    const claims = { sub: userId, username: USERNAME, role: "researcher" };
    let hits5 = 0;
    let mrrSum = 0;
    const misses: string[] = [];
    for (const { q, marker } of GOLDEN) {
      const top = await files.retrieve(claims, fileId, q);
      const rank = top.findIndex((h) => h.content.includes(marker)) + 1;
      if (rank > 0 && rank <= 5) hits5 += 1;
      if (rank > 0) mrrSum += 1 / rank;
      else misses.push(`  ✗ ${q} → ${top.slice(0, 2).map((h) => h.content.slice(0, 60).replace(/\n/g, " ⏎ ")).join(" | ")}`);
    }
    const hitAt5 = hits5 / GOLDEN.length;
    const mrr = mrrSum / GOLDEN.length;
    console.log(`golden QA: n=${String(GOLDEN.length)} hit@5=${hitAt5.toFixed(3)} MRR=${mrr.toFixed(3)}`);
    if (misses.length > 0) console.log(`misses (${String(misses.length)}):\n${misses.join("\n")}`);
    expect(hitAt5).toBeGreaterThanOrEqual(0.75);
    expect(mrr).toBeGreaterThanOrEqual(0.55);
  }, 300_000);
});
