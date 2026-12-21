import type { DmpDraftInput } from "@shared/contracts/index.js";
import { applyChanges, diffDraft, type FieldChange } from "./diff-draft.js";

export interface CarryResult {
  carried: FieldChange[];

  dropped: FieldChange[];

  snapshot: DmpDraftInput;
}

export function carryEdits(
  basedOn: DmpDraftInput,
  currentInForce: DmpDraftInput,
  newSnapshot: DmpDraftInput,
): CarryResult {
  const changes = diffDraft(currentInForce, basedOn);
  const { plan, applied, skipped } = applyChanges(newSnapshot, currentInForce, changes);
  return { carried: applied, dropped: skipped, snapshot: plan };
}

export function rebaseWorkingCopy(
  draft: DmpDraftInput,
  newSnapshot: DmpDraftInput,
  basedOn: DmpDraftInput,
): DmpDraftInput {
  const userEdits = diffDraft(draft, basedOn);
  const { plan } = applyChanges(newSnapshot, draft, userEdits);
  return plan;
}
