export type DocxBlock =
  | { kind: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { kind: "table"; headers: string[]; rows: string[][] }
  | { kind: "paragraph"; text: string };

/** markdown escape ที่ turndown ใช้ — heading_path/content ต้องคืนเป็นข้อความจริง */
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|>])/g;

/** emphasis ของ markdown เป็น noise ต่อ embedding — ตัดออกจาก text ของ block */
const EMPHASIS = /\*+|`/g;

function unescapeMd(s: string): string {
  return s.replace(ESCAPED, "$1").replace(EMPHASIS, "").trim();
}

/** ![alt](…) → alt (data URI ของรูปถูกทิ้ง — caption ถูก inject ที่ alt ก่อน turndown) */
const IMAGE_MD = /!\[([^\]]*)\]\([^)]*\)/g;

/** turndown-gfm คงตารางที่มี block element ในเซลล์ (<p>, rowspan) เป็น raw HTML ไว้ใน markdown */
const HTML_ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&nbsp;": " ",
  "&amp;": "&",
};

function decodeHtml(s: string): string {
  let out = s;
  for (let i = 0; i < 3 && /&(lt|gt|quot|apos|nbsp|amp|#\d+|#[xX][0-9a-fA-F]+);/.test(out); i += 1) {
    out = out.replace(/&(lt|gt|quot|apos|nbsp|amp|#\d+|#[xX][0-9a-fA-F]+);/g, (m, code: string) => {
      if (code.startsWith("#")) {
        const n = code[1] === "x" || code[1] === "X" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
        return Number.isNaN(n) ? m : String.fromCodePoint(n);
      }
      return HTML_ENTITIES[`&${code};`] ?? m;
    });
  }
  return out;
}

function cellText(td: string): string {
  return decodeHtml(td.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export function htmlTableToTable(html: string): { headers: string[]; rows: string[][] } | null {
  const trs = [...html.matchAll(/<tr[\s>][\s\S]*?<\/tr>/g)].map((m) => m[0]);
  if (trs.length === 0) return null;
  const rows = trs.map((tr) => [...tr.matchAll(/<t[dh][\s>][\s\S]*?<\/t[dh]>/g)].map((c) => cellText(c[0])));
  const nonEmpty = rows.filter((r) => r.some((c) => c.length > 0));
  if (nonEmpty.length === 0) return null;
  return { headers: nonEmpty[0], rows: nonEmpty.slice(1) };
}

function splitRow(line: string): string[] {
  return line
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => unescapeMd(c));
}

export function markdownToBlocks(md: string): DocxBlock[] {
  const blocks: DocxBlock[] = [];
  const lines = md.split("\n");
  let para: string[] = [];

  const flushPara = () => {
    const raw = unescapeMd(para.join("\n").replace(IMAGE_MD, "$1"));
    para = [];
    if (raw.length === 0) return;
    if (raw.startsWith("<table")) {
      const table = htmlTableToTable(raw);
      if (table !== null) {
        blocks.push({ kind: "table", headers: table.headers, rows: table.rows });
        return;
      }
    }
    blocks.push({ kind: "paragraph", text: raw });
  };

  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();

    if (trimmed.startsWith("|")) {
      flushPara();
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        if (!/^\|[\s:|-]+\|?$/.test(lines[i].trim())) tableLines.push(lines[i].trim());
        i += 1;
      }
      const rows = tableLines.map(splitRow).filter((r) => r.some((c) => c.length > 0));
      if (rows.length > 0) blocks.push({ kind: "table", headers: rows[0], rows: rows.slice(1) });
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading !== null) {
      flushPara();
      const text = unescapeMd(heading[2]);
      const level = heading[1].length;
      if (level <= 4) {
        if (text.length > 0) blocks.push({ kind: "heading", level: level as 1 | 2 | 3 | 4, text });
      } else if (text.length > 0) {
        blocks.push({ kind: "paragraph", text }); // h5-h6 ไม่นับเป็น heading
      }
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      flushPara();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1;
      if (code.length > 0) blocks.push({ kind: "paragraph", text: code.join("\n") });
      continue;
    }

    if (trimmed.length === 0) {
      flushPara();
      i += 1;
      continue;
    }

    para.push(trimmed);
    i += 1;
  }
  flushPara();
  return blocks;
}
