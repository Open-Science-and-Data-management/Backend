// unit — chunking: ตัดตาม heading/ย่อหน้า pack ถึง ~450 token (overlap 10%)
import { describe, expect, it } from "vitest";
import { type DocxBlock } from "@/features/files/docx-blocks.js";
import { blocksToChunks, chunkEmbeddingText } from "@/features/files/chunking.js";

const CFG = { targetTokens: 450, overlapPercent: 10, tableMaxTokens: 4096 };

describe("chunkEmbeddingText", () => {
  it("เติมบรรทัดบริบท [เอกสาร: … | หัวข้อ: …] หน้า content เสมอ — ตัด # และนามสกุลไฟล์ออก", () => {
    const text = chunkEmbeddingText("ชำระภายใน 30 วัน", "# สัญญา > ## เงื่อนไขการชำระเงิน", "สัญญาบริการปี2026.docx");
    expect(text).toBe("[เอกสาร: สัญญาบริการปี2026 | หัวข้อ: สัญญา > เงื่อนไขการชำระเงิน]\nชำระภายใน 30 วัน");
  });

  it("heading_path เป็น null — บรรทัดบริบทเหลือแค่ชื่อเอกสาร", () => {
    const text = chunkEmbeddingText("abc", null, "report.docx");
    expect(text).toBe("[เอกสาร: report]\nabc");
  });

  it("content ต้นฉบับไม่ถูกแก้", () => {
    expect(chunkEmbeddingText("หลาย\n\nบรรทัด", "### ลึก > ## ซ้อน", "f.pdf")).toContain("\nหลาย\n\nบรรทัด");
  });
});

const h = (level: 1 | 2 | 3, text: string): DocxBlock => ({ kind: "heading", level, text });
const p = (text: string): DocxBlock => ({ kind: "paragraph", text });

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${String(i)}`).join(" ");

describe("blocksToChunks", () => {
  it("เอกสารสั้น — 1 chunk, heading_path ตาม heading ล่าสุด, index เริ่ม 0", () => {
    const chunks = blocksToChunks([h(1, "Methods"), p("Short body.")], CFG);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ chunk_index: 0, heading_path: "# Methods" });
    expect(chunks[0].content).toContain("Short body.");
  });

  it("heading ซ้อน — heading_path เป็น H1 > H2, เปลี่ยนเมื่อเจอ heading ใหม่, heading text อยู่ใน content", () => {
    const chunks = blocksToChunks([h(1, "A"), h(2, "B"), p("one"), h(2, "C"), p("two")], CFG);
    expect(chunks).toHaveLength(3); // A | B + one | C + two
    expect(chunks[0]).toMatchObject({ heading_path: "# A", content: "A" });
    expect(chunks[1].heading_path).toBe("# A > ## B");
    expect(chunks[1].content).toContain("B");
    expect(chunks[1].content).toContain("one");
    expect(chunks[2].heading_path).toBe("# A > ## C");
    expect(chunks[2].content).toContain("two");
  });

  it("ย่อหน้ายาวเกิน target — แยก chunk, overlap ~10% ท้ายก้อนก่อน, ทุก chunk ≤ target+overlap", () => {
    const paras = [p(words(300)), p(words(300)), p(words(300))];
    const chunks = blocksToChunks(paras, CFG);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      const n = c.content.split(/\s+/).length;
      expect(n).toBeLessThanOrEqual(450 + 45); // target + 10%
    }
    // overlap: ท้าย chunk ก่อน ปรากฏต้น chunk ถัดไป
    const tail = chunks[0].content.split(/\s+/).slice(-10).join(" ");
    expect(chunks[1].content).toContain(tail);
    expect(chunks.map((c) => c.chunk_index)).toEqual(chunks.map((_, i) => i));
  });

  it("ไม่มี heading เลย — fallback heading_path null, ยัง pack ตามย่อหน้า", () => {
    const chunks = blocksToChunks([p(words(600)), p(words(600))], CFG);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.heading_path).toBeNull();
  });

  it("heading ไม่มีเนื้อหาตามหลัง — ไม่เกิด chunk เปล่า", () => {
    const chunks = blocksToChunks([h(1, "Empty"), p("real")], CFG);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].content.trim().length).toBeGreaterThan(0);
  });

  it("table block สั้น — heading chunk แยกจากตาราง, heading_path ตาม heading ล่าสุด", () => {
    const t: DocxBlock = { kind: "table", headers: ["ปี", "ผล"], rows: [["2568", "80%"], ["2569", "95%"]] };
    const chunks = blocksToChunks([h(1, "ผลงาน"), t], CFG);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({ content: "ผลงาน", heading_path: "# ผลงาน" });
    expect(chunks[1].content).toContain("| ปี | ผล |");
    expect(chunks[1].content).toContain("| 2569 | 95% |");
    expect(chunks[1].heading_path).toBe("# ผลงาน");
    expect(chunks[1].content).not.toContain("[ตาราง");
  });

  it("table เกิน tableMaxTokens — row-split ปิดหัวตารางใหม่ + label (i/n)", () => {
    const rows = Array.from({ length: 10 }, (_, i) => [`r${String(i)}`, "x".repeat(20)]);
    const t: DocxBlock = { kind: "table", headers: ["ก", "ข"], rows };
    const chunks = blocksToChunks([t], { ...CFG, tableMaxTokens: 30 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.content).toContain("| ก | ข |");
      expect(c.content.split(/\s+/).length).toBeLessThanOrEqual(60);
    }
    expect(chunks[0].content).toContain("[ตาราง 1/");
    expect(chunks.at(-1)?.content).toContain(`[ตาราง ${String(chunks.length)}/${String(chunks.length)}]`);
    expect(chunks.map((c) => c.chunk_index)).toEqual(chunks.map((_, i) => i));
  });

  it("ย่อหน้าไทยยาว (ไม่มีช่องว่าง) — นับ token แบบ script-aware, แยกเป็นหลาย chunk", () => {
    const thai = "การวิจัยและพัฒนาเทคโนโลยีดิจิทัลสำหรับการเกษตรอัจฉริยะ".repeat(40);
    const chunks = blocksToChunks([{ kind: "paragraph", text: thai }], CFG);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      const words = c.content.split(/\s+/).filter(Boolean).length;
      expect(words).toBeLessThanOrEqual(Math.ceil(450 * 1.1 / 3) + 5);
    }
    expect(chunks.map((c) => c.chunk_index)).toEqual(chunks.map((_, i) => i));
  });

  it("table คนละ heading — flush ก่อนเข้าตาราง, chunk ของตารางแยกจากย่อหน้า", () => {
    const t: DocxBlock = { kind: "table", headers: ["A"], rows: [["1"]] };
    const chunks = blocksToChunks([p("ก่อนตาราง"), h(2, "T"), t], CFG);
    expect(chunks).toHaveLength(3); // ก่อนตาราง | T | ตาราง
    expect(chunks[0].content).toContain("ก่อนตาราง");
    expect(chunks[1]).toMatchObject({ content: "T", heading_path: "## T" });
    expect(chunks[2].content).toContain("| A |");
    expect(chunks[2].heading_path).toBe("## T");
  });
});
