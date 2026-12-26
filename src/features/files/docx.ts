import { exportMarkdown } from "@docx-editor.dev/docx-to-markdown";

export interface ParseMarkdownOptions {
  /** คืน caption ของรูป (data URI) หรือ null เพื่อข้าม — ถูกฝังเป็น alt ของ image link ใน markdown */
  captionImage?: (dataUri: string) => Promise<string | null>;
}

/** docx → markdown ตรงผ่าน @docx-editor.dev (tracked changes = proposed, GFM tables, ☒/☐ checkbox) */
export async function parseDocxMarkdown(data: Buffer, opts: ParseMarkdownOptions = {}): Promise<string> {
  const dataUris = new Map<string, string>();
  let imageIndex = 0;
  const result = await exportMarkdown(data, {
    displayMode: "proposed",
    images:
      opts.captionImage === undefined
        ? false
        : {
            // placeholder URL — chunker (docx-blocks) ทิ้ง URL เหลือแต่ alt จึงไม่ต้องเก็บไฟล์จริง
            resolveUrl: (image) => {
              const url = `img-${String(imageIndex)}`;
              imageIndex += 1;
              dataUris.set(url, `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString("base64")}`);
              return url;
            },
          },
  });

  let md = result.markdown;
  for (const m of md.matchAll(/!\[([^\]]*)\]\((img-\d+)[^)]*\)/g)) {
    const dataUri = dataUris.get(m[2]);
    if (dataUri === undefined) continue;
    let caption: string | null;
    try {
      caption = (await opts.captionImage?.(dataUri)) ?? null;
    } catch {
      continue; // caption fail = ใช้รูปต่อแบบไม่มี alt
    }
    if (caption === null || caption.trim() === "") continue;
    // [] ใน alt ทำ markdown image parse พัง — เปลี่ยนเป็นวงเล็บ
    const alt = caption.trim().replaceAll("[", "(").replaceAll("]", ")").replaceAll("\n", " ");
    md = md.replaceAll(m[0], () => `![${alt}](${m[2]})`);
  }

  // docx-editor คง emphasis บาง run เป็น <strong> raw tag — แปลงเป็น ** ให้ chunker อ่านได้
  const unified = md.replaceAll(/<strong>([^<]*)<\/strong>/g, "**$1**").replaceAll("****", "**");
  return boldLinesToHeadings(unified);
}

/** เอกสารฟอร์มไทยไม่ใช้ style Heading — บรรทัด bold ครบบรรทัด (มี : ท้ายก็ได้) คือหัวข้อจริง (วัดจาก FF2569: 22/22) */
const BOLD_WHOLE_LINE = /^\s*\*\*(.+)\*\*(?::)?\s*$/;
const STRONG_WHOLE_LINE = /^\s*<strong>(.+)<\/strong>(?::)?\s*$/;

export function boldLinesToHeadings(md: string): string {
  return md
    .split("\n")
    .map((line) => {
      const strong = STRONG_WHOLE_LINE.exec(line);
      if (strong !== null) return `### ${strong[1].trim()}`;
      const stripped = line.replace(/<\/?strong>/g, "").trimEnd();
      const bold = BOLD_WHOLE_LINE.exec(stripped);
      return bold === null ? line : `### ${bold[1].trim()}`;
    })
    .join("\n");
}
