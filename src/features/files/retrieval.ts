export interface RetrievalChunk {
  chunk_index: number;
  content: string;
  heading_path: string | null;

  meta: unknown;
}

export interface SectionBlock {
  heading: string | null;
  content: string;
}

export function expandToSections(chunks: RetrievalChunk[]): SectionBlock[] {
  const blocks: { heading: string | null; parts: string[] }[] = [];
  const byHeading = new Map<string | null, { heading: string | null; parts: string[] }>();
  for (const c of chunks) {
    const acc = byHeading.get(c.heading_path);
    if (acc === undefined) {
      const fresh = { heading: c.heading_path, parts: [c.content] };
      byHeading.set(c.heading_path, fresh);
      blocks.push(fresh);
    } else if (!acc.parts.includes(c.content)) {
      acc.parts.push(c.content);
    }
  }
  return blocks.map(({ heading, parts }) => ({ heading, content: parts.join("\n\n") }));
}
