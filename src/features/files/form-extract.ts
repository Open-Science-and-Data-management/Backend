import type { RawFormDocument } from "./docx-form.js";
import { ff2569Template, type Ff2569Template, type TemplateField } from "./templates/ff2569.js";

export type FieldType = TemplateField["type"];

export interface ExtractedField {
  fieldId: string;
  sectionId: string;
  type: FieldType;
  question: string;
  value: string | null;
  enumValue: string | null;
  table: string[][] | null;
  imageRid: string | null;

  caption?: string;
  matched: boolean;
}

export interface ExtractResult {
  fields: ExtractedField[];
  misses: string[];
}

function norm(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[0-9\s\p{P}\p{S}]/gu, "");
}

function bigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}

function dice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  for (const g of A) if (B.has(g)) inter += 1;
  return (2 * inter) / (A.size + B.size);
}

function similarity(question: string, text: string): number {
  const q = norm(question);
  const t = norm(text);
  if (!q) return 0;
  if (t.includes(q)) return 0.98;
  let score = 0;
  if (t.length <= q.length * 1.6) score = dice(q, t);
  else {
    const w = Math.max(8, Math.ceil(q.length * 1.3));
    const step = Math.max(1, Math.ceil(w / 2));
    for (let j = 0; j < t.length; j += step) {
      score = Math.max(score, dice(q, t.slice(j, j + w)));
      if (j + w >= t.length) break;
    }
  }
  for (const m of question.matchAll(/\([^)]+\)/g)) {
    const p = norm(m[0].slice(1, -1));
    if (p.length >= 4 && t.includes(p)) score += 0.2;
  }
  return score;
}

interface Anchor {
  fieldId: string;
  sectionId: string;
  type: FieldType;
  question: string;
  options?: { value: string; labels: string[] }[];
  tableColumns?: string[];
  answerMarker?: string;
  isRepeatHeading?: boolean;
}

function buildAnchors(tpl: Ff2569Template): Anchor[] {
  const out: Anchor[] = [];
  for (const f of tpl.fields) {
    if (f.repeats && f.children) {
      out.push({ fieldId: f.fieldId, sectionId: f.sectionId, type: "text", question: f.question, isRepeatHeading: true });
      for (let i = 1; i <= f.repeats; i++) {
        for (const c of f.children) {
          out.push({
            fieldId: `${f.fieldId}[${String(i)}].${c.fieldId}`,
            sectionId: f.sectionId,
            type: c.type,
            question: c.question,
            options: c.options,
            tableColumns: c.tableColumns,
            answerMarker: c.answerMarker,
          });
        }
      }
    } else {
      out.push({
        fieldId: f.fieldId,
        sectionId: f.sectionId,
        type: f.type,
        question: f.question,
        options: f.options,
        tableColumns: f.tableColumns,
        answerMarker: f.answerMarker,
      });
    }
  }
  return out;
}

const NEG = /^(?:ไม่ใช่|ไม่)/;

function qCoreSegments(question: string): string[] {
  return norm(question.replace(/\([^)]*\)/g, " "))
    .split(/\s+/)
    .filter((s) => s.length >= 4);
}

interface OptionMatch {
  value: string;
  polarity: boolean;
}

function matchOption(cbLabel: string, options: NonNullable<Anchor["options"]>): OptionMatch | null {
  const raw = norm(cbLabel);
  const negated = NEG.test(cbLabel.trim());
  if (negated) {
    const stripped = norm(cbLabel.trim().replace(NEG, ""));
    let negBest: { value: string; len: number } | null = null;
    for (const o of options) {
      for (const l of o.labels) {
        const nl = norm(l);
        if (nl && stripped.includes(nl) && (!negBest || nl.length > negBest.len)) negBest = { value: o.value, len: nl.length };
      }
    }
    if (negBest) return { value: negBest.value, polarity: false };
  }

  let best: { value: string; len: number } | null = null;
  for (const o of options) {
    for (const l of o.labels) {
      const nl = norm(l);
      if (nl && raw.includes(nl) && (!best || nl.length > best.len)) best = { value: o.value, len: nl.length };
    }
  }
  return best ? { value: best.value, polarity: true } : null;
}

function resolveEnum(
  checkboxes: RawFormDocument["checkboxes"],
  from: number,
  to: number,
  options: NonNullable<Anchor["options"]>,
): string | null {
  const hits: OptionMatch[] = [];
  for (const cb of checkboxes) {
    if (!cb.checked || cb.block <= from || cb.block >= to) continue;
    const m = matchOption(cb.label, options);
    if (m) hits.push(m);
  }
  const positive = hits.find((h) => h.polarity);
  if (positive) return positive.value;

  const negated = hits.find((h) => !h.polarity);
  if (negated && options.length === 2) return options.find((o) => o.value !== negated.value)?.value ?? null;
  return null;
}

const STRONG = 0.5;
const WEAK = 0.24;
const WINDOW = 24;

const BOILERPLATE_ANSWER =
  /^\s*(?:[☒☐£]\s*|ส่วนที่\s*\d+|แสดงรายละเอียด|ใส่|กรอก|หมายเหตุ)/;

function cleanAnswer(text: string): string {
  const dots = (text.match(/\./g) ?? []).length;
  if (dots > text.length * 0.15) return "";
  if (BOILERPLATE_ANSWER.test(text)) return "";
  return text
    .replace(/^\((?:ภาษาไทย|ภาษาอังกฤษ)\)\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractFields(doc: RawFormDocument, tpl: Ff2569Template = ff2569Template): ExtractResult {
  const anchors = buildAnchors(tpl);

  const paras = doc.paragraphs.map((text, i) => ({ text, block: doc.paragraphBlocks[i] ?? -1 }));
  const tables = doc.tables.map((t, i) => ({ rows: t.rows, block: doc.tableBlocks[i] ?? -1 }));
  const images = doc.images.map((rid, i) => ({ rid, block: doc.imageBlocks[i] ?? -1 }));

  interface Matched {
    anchor: Anchor;
    block: number;
    selfAnswer: boolean;
    markerAnswer?: string;
  }
  const matches: Matched[] = [];
  const misses: string[] = [];
  let cursor = -1;

  for (const a of anchors) {
    if (a.answerMarker) {
      const markerText = a.answerMarker;
      const marker = paras.find((p) => p.block > cursor && p.block <= cursor + WINDOW && p.text.trimStart().startsWith(markerText));
      if (!marker) {
        if (process.env.FF_EXTRACT_DEBUG) console.error(`[miss-marker] ${a.fieldId} cursor=${String(cursor)}`);
        misses.push(a.fieldId);
        continue;
      }
      const raw = marker.text;
      const markerAnswer = raw.trimStart().startsWith(a.answerMarker) ? raw.trimStart().slice(a.answerMarker.length).trim() : raw;
      const qBlock = paras.find((p) => {
        if (p.block <= cursor || p.block >= marker.block) return false;
        const tn2 = norm(p.text);
        const seg = qCoreSegments(a.question);
        const qLike = tn2.includes(norm(a.question)) || tn2.includes(norm(a.question.replace(/\([^)]*\)/g, " "))) || (seg.length > 0 && seg.every((s) => tn2.includes(s)));
        return qLike && similarity(a.question, p.text) >= STRONG;
      });
      cursor = marker.block;
      matches.push({ anchor: a, block: qBlock ? qBlock.block : marker.block, selfAnswer: false, markerAnswer });
      continue;
    }

    let best: { text: string; block: number } | null = null;
    let bestScore = 0;
    for (const p of paras) {
      if (p.block <= cursor || p.block > cursor + WINDOW) continue;
      const score = similarity(a.question, p.text);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    if (!best || bestScore < WEAK) {
      if (process.env.FF_EXTRACT_DEBUG) console.error(`[miss] ${a.fieldId} best=${bestScore.toFixed(2)} cursor=${String(cursor)}`);
      misses.push(a.fieldId);
      continue;
    }
    cursor = best.block;
    const text = best.text;
    if (process.env.FF_EXTRACT_DEBUG) console.error(`[match] ${a.fieldId} block=${String(cursor)} :: ${text.slice(0, 70)}`);

    const qn = norm(a.question);
    const qCore = norm(a.question.replace(/\([^)]*\)/g, " "));
    const tn = norm(text);
    const full = dice(qn, tn);

    const segments = qCore.split(/\s+/).filter((s) => s.length >= 4);
    const isQuestionLine =
      tn.includes(qn) ||
      tn.includes(qCore) ||
      (segments.length > 0 && segments.every((s) => tn.includes(s))) ||
      (tn.startsWith(qn.slice(0, 12)) && full >= STRONG) ||
      (full >= 0.7 && tn.length <= Math.max(qn.length, 25));
    matches.push({ anchor: a, block: cursor, selfAnswer: !isQuestionLine });
  }

  const byBlock = [...matches].sort((x, y) => x.block - y.block);
  const windowEnd = new Map<Matched, number>();
  byBlock.forEach((m, i) => {
    windowEnd.set(m, byBlock[i + 1]?.block ?? Number.POSITIVE_INFINITY);
  });

  function windowTexts(m: Matched): string[] {
    const end = windowEnd.get(m) ?? Number.POSITIVE_INFINITY;
    return paras.filter((p) => p.block > m.block && p.block < end).map((p) => p.text);
  }

  const usedTables = new Set<number>();
  const fields: ExtractedField[] = [];
  for (const m of matches) {
    const a = m.anchor;
    const end = windowEnd.get(m) ?? Number.POSITIVE_INFINITY;
    let value: string | null = null;
    let enumValue: string | null = null;
    let table: string[][] | null = null;
    let imageRid: string | null = null;

    if ((a.type === "enum" || a.type === "bool") && a.options) {
      enumValue = resolveEnum(doc.checkboxes, m.block, end, a.options);
    } else if (a.type === "table" && a.tableColumns) {
      let bestTable: { rows: string[][]; block: number } | null = null;
      let bestScore = 0;
      for (const [ti, t] of tables.entries()) {
        if (usedTables.has(ti)) continue;
        if (t.block <= m.block || t.block >= end) continue;
        const header = t.rows[0] ?? [];
        const score =
          a.tableColumns.length === 0
            ? 0
            : a.tableColumns.reduce((acc, col) => {
                let colBest = 0;
                for (const h of header) colBest = Math.max(colBest, similarity(col, h));
                return acc + colBest;
              }, 0) / a.tableColumns.length;
        if (score > bestScore) {
          bestScore = score;
          bestTable = t;
        }
      }
      if (bestTable && bestScore >= STRONG) {
        usedTables.add(tables.indexOf(bestTable));
        table = bestTable.rows.slice(1);
      }
    } else if (a.type === "image") {
      const img = images.find((im) => im.block > m.block && im.block < end);
      if (img) imageRid = img.rid;
    } else if (a.isRepeatHeading) {
    } else {
      const selfText = paras.find((p) => p.block === m.block)?.text;
      const texts =
        m.markerAnswer !== undefined ? [m.markerAnswer] : m.selfAnswer && selfText !== undefined ? [selfText] : windowTexts(m);
      const cleaned = texts.map(cleanAnswer).filter((t) => t.length > 0);
      if (cleaned.length > 0) value = cleaned.join("\n");
    }

    fields.push({
      fieldId: a.fieldId,
      sectionId: a.sectionId,
      type: a.type,
      question: a.question,
      value,
      enumValue,
      table,
      imageRid,
      matched: true,
    });
  }

  const matchByAnchor = new Map(matches.map((m) => [m.anchor, m]));
  const imageAnchors = anchors.filter((a) => a.type === "image" && matchByAnchor.has(a));
  const boundRids = new Set(fields.map((f) => f.imageRid).filter((r) => r !== null));
  for (const imgAnchor of imageAnchors) {
    const imgField = fields.find((f) => f.fieldId === imgAnchor.fieldId);
    const anchorMatch = matchByAnchor.get(imgAnchor);
    if (!imgField || imgField.imageRid !== null || anchorMatch === undefined) continue;
    const start = anchorMatch.block;
    const anchorIdx = anchors.indexOf(imgAnchor);
    const sortedNextBlocks = anchors
      .slice(anchorIdx + 1)
      .filter((a) => a.sectionId !== imgAnchor.sectionId && matchByAnchor.has(a))
      .map((a) => matchByAnchor.get(a)?.block ?? Number.POSITIVE_INFINITY)
      .sort((x, y) => x - y);
    const end = sortedNextBlocks.length > 0 ? sortedNextBlocks[0] : Number.POSITIVE_INFINITY;
    const loose = images.find((im) => im.block > start && im.block < end && !boundRids.has(im.rid));
    if (loose) {
      imgField.imageRid = loose.rid;
      boundRids.add(loose.rid);
    }
  }

  return { fields, misses };
}
