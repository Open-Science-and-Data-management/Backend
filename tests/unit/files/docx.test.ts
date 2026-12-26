// unit — parseDocxMarkdown: docx fixture จริง → markdown (GFM/HTML tables, image data URI), broken.docx → throw
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseDocx, parseDocxMarkdown } from "@/features/files/docx.js";

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url)));

describe("parseDocxMarkdown", () => {
  it("ff2569 fixture — มีทั้ง GFM table และ HTML table จากตารางซับซ้อน", async () => {
    const md = await parseDocxMarkdown(fixture("ff2569-proposal.docx"));
    expect(md.length).toBeGreaterThan(10_000);
    expect(md).toContain("บูรณาการเทคโนโลดิจิตอลเพื่อยกระดับสู่นวัตกรรมหลังการเก็บเกี่ยว");
    expect(md).toContain("\n|"); // GFM table
    expect(md).toContain("<table"); // HTML table ที่ gfm คงไว้
  });

  it("proposal-sample fixture — paragraph ธรรมดา", async () => {
    const md = await parseDocxMarkdown(fixture("proposal-sample.docx"));
    expect(md).toContain("Urban Pollinator Genomics Proposal");
    expect(md).not.toContain("<table");
  });

  it("broken.docx → throw (service แปลงเป็น 422)", async () => {
    await expect(parseDocxMarkdown(fixture("broken.docx"))).rejects.toThrow();
  });
});

describe("parseDocx (raw text)", () => {
  it("เก็บ raw text ต่อ (debug baseline)", async () => {
    const text = await parseDocx(fixture("proposal-sample.docx"));
    expect(text).toContain("Urban Pollinator Genomics Proposal");
  });
});
