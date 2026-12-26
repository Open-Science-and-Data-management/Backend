import { readFileSync } from "node:fs";
import { exportMarkdown } from "@docx-editor.dev/docx-to-markdown";
import { parseDocxMarkdown } from "@/features/files/docx.js";

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith("--"));
const path = args.find((a) => !a.startsWith("--"));
const html = flags.includes("--html");
const noImg = flags.includes("--no-img");
if (path === undefined) {
  console.error("usage: npm run tsx scripts/docx-md-preview.ts <file.docx> [--html] [--no-img]");
  process.exit(1);
}

const buffer = readFileSync(path);
if (html) {
  // markdown ดิบจาก docx-editor (ก่อน heuristic/caption — parseDocxMarkdown จะเติมเอง)
  const { markdown } = await exportMarkdown(buffer, { displayMode: "proposed" });
  // --no-img: ย่อ data URI ของรูปเป็น [img] เพื่อให้เห็นโครงสร้าง ไม่ให้ base64 ท่วมจอ
  console.log(noImg ? markdown.replace(/src="data:[^"]*"/g, 'src="…[img]"') : markdown);
} else {
  const md = await parseDocxMarkdown(buffer);
  // --no-img: ย่อรูป markdown เป็น ![…[img]](…) กัน base64 ท่วมจอ
  console.log(noImg ? md.replace(/!\[[^\]]*\]\(data:[^)]*\)/g, "![…[img]](…)") : md);
}
