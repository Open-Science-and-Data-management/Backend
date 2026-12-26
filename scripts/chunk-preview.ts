import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseDocxMarkdown } from "@/features/files/docx.js";
import { markdownToBlocks } from "@/features/files/docx-blocks.js";
import { blocksToChunks, chunkEmbeddingText } from "@/features/files/chunking.js";
import { loadConfig } from "@/shared/config/index.js";

// preview ว่าเอกสารถูกหั่น chunk ยังไง และ text ที่จะส่งเข้า embedding หน้าตาเป็นอย่างไร
// ไม่เรียก VLM caption (ไม่มี captionImage) — รูปคงเป็น placeholder ตาม alt, ไม่เสีย quota
const path: string | undefined = process.argv[2];
if (typeof path !== "string") {
  console.error("usage: npm run tsx scripts/chunk-preview.ts <file.docx>");
  process.exit(1);
}

const rag = (await loadConfig()).files.rag;
const markdown = await parseDocxMarkdown(readFileSync(path));
const chunks = blocksToChunks(markdownToBlocks(markdown), {
  targetTokens: rag.chunkTargetTokens,
  overlapPercent: rag.chunkOverlapPercent,
  tableMaxTokens: rag.chunkTableMaxTokens,
});
const filename = basename(path);

console.log(
  `chunks: ${String(chunks.length)} | target ${String(rag.chunkTargetTokens)} tok | overlap ${String(rag.chunkOverlapPercent)}% | เอกสาร: ${filename}`,
);
for (const c of chunks) {
  const embed = chunkEmbeddingText(c.content, c.heading_path, filename);
  console.log(
    `\n===== chunk ${String(c.chunk_index + 1)}/${String(chunks.length)} | heading: ${c.heading_path ?? "(ไม่มี)"} | ${String(embed.length)} chars =====`,
  );
  console.log(embed);
}
