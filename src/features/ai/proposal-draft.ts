import { z } from "zod";
import { DRAFT_KEYS } from "@/database/schema/index.js";

export const PROPOSAL_MAX_CHARS = 100_000;

/** structured output ผ่าน AI SDK: บังคับแค่ "object ที่ parse/validate ได้" —
 *  กติกา key set (DRAFT_KEYS) ยังตรวจตอนเขียน DB ผ่าน draftWritable เหมือนเดิม */
export const proposalDraftSchema = z.record(z.string(), z.unknown());
export type ProposalDraft = z.infer<typeof proposalDraftSchema>;

export function draftWritable(draft: unknown): draft is Record<string, unknown> {
  return (
    draft !== null &&
    typeof draft === "object" &&
    !Array.isArray(draft) &&
    Object.keys(draft).every((key) => DRAFT_KEYS.includes(key))
  );
}

