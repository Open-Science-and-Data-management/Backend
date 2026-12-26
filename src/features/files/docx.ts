import { convertToHtml, extractRawText } from "mammoth";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import type { MammothElement } from "./checkbox.js";

export function parseDocx(data: Buffer): Promise<string> {
  return extractRawText({ buffer: data }).then((r) => r.value);
}

export interface ParseMarkdownOptions {
  /** mammoth transformDocument (เช่น checkbox injection จาก checkbox.ts) */
  transformDocument?: (element: MammothElement) => MammothElement;
  /** คืน caption ของรูป (data URI) หรือ null เพื่อข้าม — ถูกใส่เป็น alt ก่อนแปลงเป็น markdown */
  captionImage?: (dataUri: string) => Promise<string | null>;
}

/** docx → markdown string (heading ATX, GFM tables) ผ่าน mammoth HTML → turndown(+gfm) */
export async function parseDocxMarkdown(data: Buffer, opts: ParseMarkdownOptions = {}): Promise<string> {
  const { value: html } = await convertToHtml(
    { buffer: data },
    opts.transformDocument === undefined ? undefined : { transformDocument: opts.transformDocument },
  );
  let withCaptions = html;
  if (opts.captionImage !== undefined) {
    for (const m of withCaptions.matchAll(/<img\b[^>]*src="(data:[^"]+)"/g)) {
      try {
        const alt = await opts.captionImage(m[1]);
        if (alt !== null && alt.trim() !== "") {
          withCaptions = withCaptions.replace(m[0], m[0].replace(/src="/, `alt="${alt.replaceAll('"', "&quot;")}" src="`));
        }
      } catch {
        // caption fail = ใช้รูปต่อแบบไม่มี alt
      }
    }
  }
  const service = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
  service.use(gfm);
  return service.turndown(withCaptions);
}
