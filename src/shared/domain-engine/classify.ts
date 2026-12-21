import type { FieldChange } from "./diff-draft.js";

export function classify(changes: FieldChange[]): "minor" | "major" {
  return changes.some((c) => c.edit_type === "major") ? "major" : "minor";
}
