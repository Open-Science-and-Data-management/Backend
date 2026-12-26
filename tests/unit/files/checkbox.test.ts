// unit — checkbox: อ่าน state จาก document.xml + inject "[x]/[ ]" ผ่าน mammoth transformDocument
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkboxTransform, normalizePara, readCheckboxParas } from "@/features/files/checkbox.js";
import { markdownToBlocks } from "@/features/files/docx-blocks.js";
import { parseDocxMarkdown } from "@/features/files/docx.js";

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url)));

describe("readCheckboxParas", () => {
  it("fixture ff2569 — ได้ย่อหน้าพร้อม states ครบ 77 checkbox", async () => {
    const paras = await readCheckboxParas(fixture("ff2569-proposal.docx"));
    const total = paras.reduce((n, p) => n + p.states.length, 0);
    expect(total).toBe(77);
    expect(paras.length).toBeGreaterThan(0);
    for (const p of paras) {
      expect(p.text.length).toBeGreaterThan(0);
      expect(p.states.every((s) => typeof s === "boolean")).toBe(true);
    }
  });

  it("docx ไม่มี checkbox — คืน []", async () => {
    expect(await readCheckboxParas(fixture("proposal-sample.docx"))).toEqual([]);
  });
});

describe("checkboxTransform", () => {
  const el = (text: string) => ({ type: "paragraph", children: [{ type: "text", value: text }] });

  it("inject marker นำหน้า text ของ paragraph ที่ตรง", () => {
    const transform = checkboxTransform([{ text: "ทางเลือก A", states: [true] }, { text: "ทางเลือก B", states: [false] }]);
    expect(transform(el("ทางเลือก A")).children?.[0]?.value).toBe("[x] ทางเลือก A");
    expect(transform(el("ทางเลือก B")).children?.[0]?.value).toBe("[ ] ทางเลือก B");
  });

  it("normalize — glyph/nbsp ไม่บังคู่", () => {
    expect(normalizePara("\u00a0☒ ทางเลือก")).toBe("ทางเลือก");
    const transform = checkboxTransform([{ text: "ทางเลือก", states: [false] }]);
    expect(transform(el("ทางเลือก")).children?.[0]?.value).toBe("[ ] ทางเลือก");
  });

  it("paragraph ที่ไม่ตรง — ไม่แตะ", () => {
    const transform = checkboxTransform([{ text: "มีจริง", states: [true] }]);
    expect(transform(el("ไม่เกี่ยว")).children?.[0]?.value).toBe("ไม่เกี่ยว");
  });

  it("end-to-end: ff2569 ผ่าน parseDocxMarkdown มี [x]/[ ] ใน markdown", async () => {
    const buf = fixture("ff2569-proposal.docx");
    const md = await parseDocxMarkdown(buf, {
      transformDocument: checkboxTransform(await readCheckboxParas(buf)),
    });
    // turndown escape [ ] เป็น \[ \] — เช็คที่ระดับ block หลัง unescape
    const texts = markdownToBlocks(md).map((b) => ("text" in b ? b.text : ""));
    expect(texts.some((t) => t.includes("[x]"))).toBe(true);
    expect(texts.some((t) => t.includes("[ ]"))).toBe(true);
  });
});
