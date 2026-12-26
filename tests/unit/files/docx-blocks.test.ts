// unit — markdownToBlocks: ATX heading / GFM table / raw HTML table / image→alt / h5-h6 เป็น paragraph
import { describe, expect, it } from "vitest";
import { htmlTableToTable, markdownToBlocks } from "@/features/files/docx-blocks.js";

describe("markdownToBlocks", () => {
  it("heading ATX h1-h4 + heading text unescape", () => {
    const blocks = markdownToBlocks("# หมวดหนึ่ง\n\n## ย่อย \\| พิเศษ\n\n### ลึก\n\n#### ลึกสุด");
    expect(blocks).toEqual([
      { kind: "heading", level: 1, text: "หมวดหนึ่ง" },
      { kind: "heading", level: 2, text: "ย่อย | พิเศษ" },
      { kind: "heading", level: 3, text: "ลึก" },
      { kind: "heading", level: 4, text: "ลึกสุด" },
    ]);
  });

  it("h5-h6 และข้อความทั่วไปเป็น paragraph", () => {
    const blocks = markdownToBlocks("##### ระดับห้า\n\n###### ระดับหก\n\nข้อความธรรมดา");
    expect(blocks).toEqual([
      { kind: "paragraph", text: "ระดับห้า" },
      { kind: "paragraph", text: "ระดับหก" },
      { kind: "paragraph", text: "ข้อความธรรมดา" },
    ]);
  });

  it("GFM table — separator หาย, cell unescape", () => {
    const md = "| หัว A | หัว B |\n| --- | --- |\n| a1 | b \\| หนี |\n| a2 | b2 |";
    const blocks = markdownToBlocks(md);
    expect(blocks).toEqual([
      { kind: "table", headers: ["หัว A", "หัว B"], rows: [["a1", "b | หนี"], ["a2", "b2"]] },
    ]);
  });

  it("raw HTML table (จาก turndown-gfm เมื่อเซลล์มี <p>) กลายเป็น table block", () => {
    const html =
      "<table><tbody><tr><td><p><strong>ปี</strong></p></td><td><p>ผล</p></td></tr>" +
      "<tr><td><p>2569</p></td><td><p>100%</p></td></tr></tbody></table>";
    const blocks = markdownToBlocks(html);
    expect(blocks).toEqual([{ kind: "table", headers: ["ปี", "ผล"], rows: [["2569", "100%"]] }]);
  });

  it("image inline — เหลือ alt เป็นข้อความ, alt ว่างถูกทิ้ง", () => {
    const blocks = markdownToBlocks("ก่อน ![คำอธิบายรูป](data:image/png;base64,AAAA) หลัง\n\n![](data:image/png;base64,BBBB)");
    expect(blocks).toEqual([{ kind: "paragraph", text: "ก่อน คำอธิบายรูป หลัง" }]);
  });

  it("emphasis markers ถูกตัดออกจากข้อความ", () => {
    const blocks = markdownToBlocks("**ตัวหนา** และ *เอียง* กับ `โค้ด`");
    expect(blocks).toEqual([{ kind: "paragraph", text: "ตัวหนา และ เอียง กับ โค้ด" }]);
  });

  it("code fence รวมเป็น paragraph เดียว", () => {
    const blocks = markdownToBlocks("```\na = 1\nb = 2\n```");
    expect(blocks).toEqual([{ kind: "paragraph", text: "a = 1\nb = 2" }]);
  });
});

describe("htmlTableToTable", () => {
  it("decode entity ในเซลล์", () => {
    const t = htmlTableToTable("<table><tr><td>A &amp; B</td><td>&lt;tag&gt;</td></tr></table>");
    expect(t).toEqual({ headers: ["A & B", "<tag>"], rows: [] });
  });

  it("ตารางว่าง → null", () => {
    expect(htmlTableToTable("<table><tbody></tbody></table>")).toBeNull();
    expect(htmlTableToTable("ข้อความธรรมดา")).toBeNull();
  });
});
