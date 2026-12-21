import type { DmpDraftInput } from "@shared/contracts/index.js";
import { applyChanges, type FieldChange } from "./diff-draft.js";

export interface FoldResult {
  snapshot: DmpDraftInput;

  minorEdits: FieldChange[];
}

export function foldMinor(
  snapshot: DmpDraftInput,
  working: DmpDraftInput,
  changes: FieldChange[],
): FoldResult {
  const minorChanges = changes.filter((c) => c.edit_type !== "major");
  const { plan, applied } = applyChanges(snapshot, working, minorChanges);
  return { snapshot: plan, minorEdits: applied };
}
