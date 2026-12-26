import type { DocxBlock } from "./docx-blocks.js";

export type Chunk = {
  chunk_index: number;
  content: string;
  heading_path: string | null;
};

export interface ChunkConfig {
  targetTokens: number;
  overlapPercent: number;
  tableMaxTokens: number;
}

/** Script ที่เขียนติดกันไม่มีช่องว่าง (ไทย/ญี่ปุ่น/จีน/เกาหลี) — whitespace split ไม่เวิร์ก */
const SCRIPT_RUN = /[\u0E00-\u0E7F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/;

type Tok = { t: string; sepBefore: string };

/**
 * ประมาณ token: คำตามช่องว่าง แต่ run ของ script ไม่มีช่องว่างถูกตัดเป็นท่อน 3 ตัวอักษร
 * เพื่อให้การนับ token/split/overlap ของข้อความไทยใกล้เคียง tokenizer จริง
 * sepBefore จำตัวคั่นเดิม ("" ภายในคำเดียวกัน, " " ระหว่างคำ) เพื่อประกอบข้อความกลับได้ถูกต้อง
 */
function tokens(text: string): Tok[] {
  const out: Tok[] = [];
  let first = true;
  for (const w of text.split(/\s+/)) {
    if (w.length === 0) continue;
    let sep = first ? "" : " ";
    first = false;
    let i = 0;
    while (i < w.length) {
      if (!SCRIPT_RUN.test(w[i]!)) {
        const start = i;
        while (i < w.length && !SCRIPT_RUN.test(w[i]!)) i += 1;
        out.push({ t: w.slice(start, i), sepBefore: sep });
        sep = "";
        continue;
      }
      const start = i;
      while (i < w.length && SCRIPT_RUN.test(w[i]!)) i += 1;
      const run = w.slice(start, i);
      for (let k = 0; k < run.length; k += 3) {
        out.push({ t: run.slice(k, k + 3), sepBefore: sep });
        sep = "";
      }
    }
  }
  return out;
}

function joinToks(toks: Tok[]): string {
  let out = "";
  for (const tok of toks) out += tok.sepBefore + tok.t;
  return out;
}

function joinParagraphs(paras: string[]): string {
  return paras.join("\n\n");
}

export function blocksToChunks(blocks: DocxBlock[], config: ChunkConfig): Chunk[] {
  const overlapTokens = Math.floor((config.targetTokens * config.overlapPercent) / 100);
  const stack: { level: number; text: string }[] = [];
  const chunks: Chunk[] = [];
  let paras: string[] = [];
  let count = 0;

  const headingPath = () =>
    stack.length === 0 ? null : stack.map((s) => `${"#".repeat(s.level)} ${s.text}`).join(" > ");

  const pushTable = (headers: string[], rawRows: string[][]) => {
    const cap = config.tableMaxTokens;
    const rows = rawRows.filter((r) => r.some((c) => c.length > 0));
    const groups: string[][][] = [];
    let cur: string[][] = [];
    for (const row of rows) {
      if (cur.length > 0 && tokens(tableMarkdown(headers, [...cur, row])).length > cap) {
        groups.push(cur);
        cur = [];
      }
      cur.push(row);
    }
    if (cur.length > 0) groups.push(cur);
    if (groups.length === 0 && headers.some((h) => h.length > 0)) groups.push([]);
    groups.forEach((g, idx) => {
      const label = groups.length > 1 ? `[ตาราง ${String(idx + 1)}/${String(groups.length)}]\n` : "";
      chunks.push({ chunk_index: chunks.length, content: label + tableMarkdown(headers, g), heading_path: headingPath() });
    });
  };

  const flush = (carry: boolean) => {
    if (paras.length === 0) return;
    let content = joinParagraphs(paras);
    if (carry && chunks.length > 0 && overlapTokens > 0) {
      const prevTokens = tokens(chunks[chunks.length - 1].content);
      const overlap = joinToks(prevTokens.slice(-overlapTokens));
      if (overlap.length > 0) content = `${overlap}\n\n${content}`;
    }
    chunks.push({ chunk_index: chunks.length, content, heading_path: headingPath() });
    paras = [];
    count = 0;
  };

  for (const block of blocks) {
    if (block.kind === "table") {
      flush(false);
      pushTable(block.headers, block.rows);
      continue;
    }
    if (block.kind === "heading") {
      flush(false);
      while (stack.length > 0 && stack[stack.length - 1].level >= block.level) stack.pop();
      stack.push({ level: block.level, text: block.text });
      // heading text ต้องอยู่ใน content ด้วย (heading เดี่ยวๆ เช่น title block ไม่งั้นหายจาก chunks ทั้ง marker)
      paras.push(block.text);
      count += tokens(block.text).length;
      continue;
    }
    const words = tokens(block.text);
    if (words.length === 0) continue;
    if (words.length > config.targetTokens) {
      for (let i = 0; i < words.length; i += config.targetTokens) {
        flush(false);
        paras = [joinToks(words.slice(i, i + config.targetTokens))];
        flush(true);
      }
      continue;
    }
    if (count + words.length > config.targetTokens) flush(true);
    paras.push(block.text);
    count += words.length;
  }
  flush(false);
  return chunks;
}

/**
 * text ที่ส่งเข้า embedding — เติมบรรทัดบริบทหน้า content (contextual retrieval):
 * ชื่อเอกสาร + หัวข้อปัจจุบัน เพื่อให้ chunk สั้นๆ ที่ตัดขาดจากหัวข้อยังค้นเจอ
 * content ใน DB ยังเป็นข้อความเปล่า; prefix ถูกเติมเฉพาะตอน embed
 */
export function chunkEmbeddingText(content: string, headingPath: string | null, filename: string): string {
  const name = filename.replace(/\.[^.]+$/, "");
  const heading =
    headingPath === null
      ? null
      : headingPath.split(" > ")
          .map((s) => s.replace(/^#+\s*/, ""))
          .join(" > ");
  const prefix = heading === null ? `[เอกสาร: ${name}]` : `[เอกสาร: ${name} | หัวข้อ: ${heading}]`;
  return `${prefix}\n${content}`;
}

function tableMarkdown(headers: string[], rows: string[][]): string {
  const lines = [`| ${headers.join(" | ")} |`];
  for (const row of rows) {
    lines.push(`| ${row.map((c) => c.trim().replace(/\s+/g, " ")).join(" | ")} |`);
  }
  return lines.join("\n");
}
