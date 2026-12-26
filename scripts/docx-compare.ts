import { readFileSync } from "node:fs";
import { exportMarkdown } from "@docx-editor.dev/docx-to-markdown";
import { parseOffice } from "officeparser";
import { parseDocxMarkdown } from "@/features/files/docx.js";

const path = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (path === undefined) {
  console.error("usage: npx tsx scripts/docx-compare.ts <file.docx>");
  process.exit(1);
}
const buffer = readFileSync(path);

const census = (label: string, md: string) => {
  const headings = [...md.matchAll(/^#{1,6}\s/gm)].length;
  const tableRows = [...md.matchAll(/^\|/gm)].length;
  const rawHtml = [...md.matchAll(/<[a-z][a-z0-9]*[ />]/g)].length;
  console.log(`[${label}] chars=${String(md.length)}  #headings=${String(headings)}  |table-rows=${String(tableRows)}  raw-html-tags=${String(rawHtml)}\n`);
};

console.log("\n========== 1) current: mammoth → turndown (parseDocxMarkdown) ==========");
const current = await parseDocxMarkdown(buffer);
census("current", current);
console.log(current);

console.log("\n========== 2) @docx-editor.dev/docx-to-markdown (direct, displayMode=proposed) ==========");
const exported = await exportMarkdown(buffer, { displayMode: "proposed" });
census("docx-editor", exported.markdown);
console.log(`warnings: ${exported.warnings.length === 0 ? "none" : JSON.stringify(exported.warnings, null, 2)}\n`);
console.log(exported.markdown);

console.log("\n========== 3) officeparser (direct, ast.to('md')) ==========");
const ast = await parseOffice(buffer);
const office = (await ast.to("md")).value;
census("officeparser", office);
console.log(office);
