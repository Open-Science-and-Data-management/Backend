// unit — parseDocxMarkdown: docx fixture จริง → markdown (GFM tables, ☒/☐ checkbox, ### heading heuristic), broken.docx → throw
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { boldLinesToHeadings, parseDocxMarkdown } from "@/features/files/docx.js";

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url)));

describe("parseDocxMarkdown", () => {
  it("ff2569 fixture — ตาราง GFM + heading จาก bold-line + checkbox ☒/☐", async () => {
    const md = await parseDocxMarkdown(fixture("ff2569-proposal.docx"));
    expect(md.length).toBeGreaterThan(10_000);
    expect(md).toContain("บูรณาการเทคโนโลดิจิตอลเพื่อยกระดับสู่นวัตกรรมหลังการเก็บเกี่ยว");
    expect(md).toContain("\n|"); // ตาราง GFM
    expect(md).toContain("### ส่วนที่ 1"); // heuristic bold-line → heading
    expect(md.match(/☒|☐/g)?.length ?? 0).toBeGreaterThan(0); // checkbox เป็นอักขระ ไม่ใช่ raw HTML
    expect(md).not.toContain("<input"); // ไม่มี checkbox raw HTML อีกแล้ว
  });

  it("proposal-sample fixture — paragraph ธรรมดา ไม่มี heading ปลอม", async () => {
    const md = await parseDocxMarkdown(fixture("proposal-sample.docx"));
    expect(md).toContain("Urban Pollinator Genomics Proposal");
    expect(md).not.toContain("###");
  });

  it("broken.docx → throw (service แปลงเป็น 422)", async () => {
    await expect(parseDocxMarkdown(fixture("broken.docx"))).rejects.toThrow();
  });

  it("captionImage — caption ถูกฝังเป็น alt, throw/null → คงเดิม", async () => {
    const md = await parseDocxMarkdown(fixture("ff2569-proposal.docx"), {
      captionImage: () => Promise.resolve("ตารางสรุปงบประมาณ"),
    });
    expect(md).toContain("![ตารางสรุปงบประมาณ](img-");
    expect(md).not.toContain("![](img-"); // ทุกรูปมี caption เป็น alt (ไม่มี alt ว่าง)

    const mdNoCap = await parseDocxMarkdown(fixture("ff2569-proposal.docx"), {
      captionImage: () => Promise.resolve(null),
    });
    expect(mdNoCap).toContain("](img-"); // null = คง placeholder ไว้
  });
});

describe("boldLinesToHeadings", () => {
  it("bold ครบบรรทัด → ### (รวม : และ <strong> ปะปน), บรรทัดอื่นคงเดิม", () => {
    const md = [
      "**ส่วนที่ 1 ข้อมูลทั่วไป**",
      "**แนวคิด:**",
      "**ทบทวนวรรณกรรม**<strong>:</strong>",
      "<strong>ผลผลิต</strong>",
      "**กิจกรรมย่อยที่ 1 หัวข้อยาว 131 ตัวอักษรก็ยังเป็นหัวข้อจริงตามข้อมูลจากเอกสาร FF2569**",
      "**บรรทัดนี้ bold** แต่มีคำต่อท้าย",
      "paragraph ปกติ **เน้นคำ** กลางประโยค",
    ].join("\n");
    expect(boldLinesToHeadings(md).split("\n")).toEqual([
      "### ส่วนที่ 1 ข้อมูลทั่วไป",
      "### แนวคิด:",
      "### ทบทวนวรรณกรรม",
      "### ผลผลิต",
      "### กิจกรรมย่อยที่ 1 หัวข้อยาว 131 ตัวอักษรก็ยังเป็นหัวข้อจริงตามข้อมูลจากเอกสาร FF2569",
      "**บรรทัดนี้ bold** แต่มีคำต่อท้าย",
      "paragraph ปกติ **เน้นคำ** กลางประโยค",
    ]);
  });
});
