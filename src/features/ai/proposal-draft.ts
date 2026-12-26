import { DRAFT_KEYS } from "@/database/schema/index.js";

export const PROPOSAL_MAX_CHARS = 100_000;

export function draftWritable(draft: unknown): draft is Record<string, unknown> {
  return (
    draft !== null &&
    typeof draft === "object" &&
    !Array.isArray(draft) &&
    Object.keys(draft).every((key) => DRAFT_KEYS.includes(key))
  );
}

export function parseProposal(content: string | null): unknown {
  if (content === null) return undefined;
  const asObject = (text: string): unknown => {
    try {
      const parsed = JSON.parse(text) as unknown;
      return parsed !== null && typeof parsed === "object" ? parsed : undefined;
    } catch {
      return undefined;
    }
  };
  const whole = asObject(content);
  if (whole !== undefined) return whole;
  const trimmed = content.trim().replace(/```\s*$/, "").trimEnd();
  if (!trimmed.endsWith("}")) return undefined;
  for (let i = trimmed.indexOf("{"); i !== -1; i = trimmed.indexOf("{", i + 1)) {
    const candidate = asObject(trimmed.slice(i));
    if (candidate !== undefined) return candidate;
  }
  return undefined;
}
