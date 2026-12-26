import JSZip from "jszip";

export interface CheckboxPara {
  text: string;
  states: boolean[];
}

const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" };

function decodeXml(s: string): string {
  let out = s;
  for (let i = 0; i < 5 && /&(lt|gt|quot|apos|amp|#\d+|#[xX][0-9a-fA-F]+);/.test(out); i += 1) {
    out = out.replace(/&(lt|gt|quot|apos|amp|#\d+|#[xX][0-9a-fA-F]+);/g, (m, code: string) => {
      if (code.startsWith("#")) {
        const n = code[1] === "x" || code[1] === "X" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
        return Number.isNaN(n) ? m : String.fromCodePoint(n);
      }
      return ENTITIES[`&${code};`] ?? m;
    });
  }
  return out;
}

/** เทียบข้อความย่อหน้า: ตัด glyph checkbox ที่ Word เขียนทับ, nbsp, และช่องว่างซ้ำ */
export function normalizePara(s: string): string {
  return s
    .replace(/[\u00a0\u200b]/g, " ")
    .replace(/[☒☐☑□]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function paragraphText(pXml: string): string {
  const parts = [...pXml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]);
  return decodeXml(parts.join(""));
}

export async function readCheckboxParas(data: Buffer): Promise<CheckboxPara[]> {
  const zip = await JSZip.loadAsync(data);
  const docFile = zip.file("word/document.xml");
  if (docFile === null) return [];
  const xml = await docFile.async("string");
  const out: CheckboxPara[] = [];
  for (const m of xml.matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)) {
    const states = [...m[0].matchAll(/<w14:checkbox>[\s\S]*?<w14:checked w14:val="(\d)"/g)].map((c) => c[1] === "1");
    if (states.length === 0) continue;
    const text = normalizePara(paragraphText(m[0]));
    if (text.length > 0) out.push({ text, states });
  }
  return out;
}

export type MammothElement = { type: string; children?: MammothElement[]; value?: string };

/**
 * mammoth transformDocument — คืน paragraph ที่มี checkbox โดยเติม "[x] "/"[ ] " นำหน้า
 * จับคู่ด้วย normalized text (multiset) — ไม่พึ่ง index เพราะลำดับ XML กับ mammoth tree อาจต่างกัน
 */
export function checkboxTransform(paras: CheckboxPara[]): (element: MammothElement) => MammothElement {
  const pending = new Map<string, boolean[][]>();
  for (const p of paras) {
    const list = pending.get(p.text) ?? [];
    list.push(p.states);
    pending.set(p.text, list);
  }

  const firstText = (element: MammothElement): MammothElement | null => {
    for (const child of element.children ?? []) {
      if (child.type === "text" && typeof child.value === "string") return child;
      const nested = firstText(child);
      if (nested !== null) return nested;
    }
    return null;
  };

  // mammoth เรียก transformDocument ครั้งเดียวกับ document root — recurse เองทุก element
  function transformElement(element: MammothElement): MammothElement {
    if (element.children !== undefined) {
      element = { ...element, children: element.children.map(transformElement) };
    }
    if (element.type !== "paragraph" || pending.size === 0) return element;
    const text = (element.children ?? [])
      .flatMap(function walk(c): string[] {
        return c.type === "text" && typeof c.value === "string" ? [c.value] : (c.children ?? []).flatMap(walk);
      })
      .join("");
    const queue = pending.get(normalizePara(text));
    if (queue === undefined || queue.length === 0) return element;
    const states = queue.shift()!;
    const target = firstText(element);
    if (target !== null) target.value = `${states.map((s) => (s ? "[x]" : "[ ]")).join(" ")} ${target.value}`;
    return element;
  }

  return transformElement;
}
