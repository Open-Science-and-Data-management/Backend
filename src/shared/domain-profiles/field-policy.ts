export type FieldPermission = "ai" | "human" | "locked";

export type FieldKind =
  "prose" | "choice" | "date" | "number" | "identifier" | "boolean" | "list";

export interface FieldPolicy {
  permission: FieldPermission;
  kind: FieldKind;
  isMajorTrigger?: boolean;
  editableBeforeApproval?: boolean;

  noAiAssist?: boolean;
}

export type RegenerateMode = "rewrite" | "polish";

export const regenerateMode = (policy?: FieldPolicy): RegenerateMode | null => {
  if (!policy || policy.kind !== "prose" || policy.noAiAssist) return null;
  if (policy.permission === "ai") return "rewrite";
  if (policy.permission === "human") return "polish";
  return null;
};

export const isWordingOnly = (direction: { kind: string }) =>
  direction.kind === "shorter" || direction.kind === "formal";

export const canRegenerate = (policy?: FieldPolicy): boolean =>
  regenerateMode(policy) !== null;

export const dmpFieldPolicy: Record<string, FieldPolicy> = {
  title: { permission: "ai", kind: "prose" },
  description: { permission: "ai", kind: "prose" },
  language: { permission: "ai", kind: "choice" },
  alternate_identifier: { permission: "human", kind: "identifier" },

  begin_date: {
    permission: "locked",
    kind: "date",
    editableBeforeApproval: true,
    isMajorTrigger: true,
  },
  end_date: {
    permission: "locked",
    kind: "date",
    editableBeforeApproval: true,
    isMajorTrigger: true,
  },
  ethical_issues_exist: {
    permission: "human",
    kind: "boolean",
    isMajorTrigger: true,
  },
  ethical_issues_description: { permission: "human", kind: "prose" },

  ethical_issues_report: { permission: "human", kind: "identifier" },

  indigenous_considerations: {
    permission: "human",
    kind: "prose",
    isMajorTrigger: true,
    noAiAssist: true,
  },
  schema_version: { permission: "locked", kind: "identifier" },
};

export const datasetFieldPolicy: Record<string, FieldPolicy> = {
  title: { permission: "ai", kind: "prose" },
  description: { permission: "ai", kind: "prose" },
  keyword: { permission: "ai", kind: "list" },
  schema_fields: { permission: "ai", kind: "list" },
  access: { permission: "human", kind: "choice", isMajorTrigger: true },
  personal_data: { permission: "human", kind: "choice", isMajorTrigger: true },
  sensitive_data: { permission: "human", kind: "choice" },
  personal_data_plan: {
    permission: "human",
    kind: "prose",
    isMajorTrigger: true,
  },
  protection_level: {
    permission: "human",
    kind: "choice",
    isMajorTrigger: true,
  },
  security_classification_level: {
    permission: "human",
    kind: "choice",
    isMajorTrigger: true,
  },
  "preservation.statement": { permission: "human", kind: "prose" },

  "preservation.repository": {
    permission: "human",
    kind: "identifier",
    isMajorTrigger: true,
  },
  "preservation.duration": {
    permission: "human",
    kind: "choice",
    isMajorTrigger: true,
  },
  "distribution.license": {
    permission: "human",
    kind: "identifier",
    isMajorTrigger: true,
  },
};

export const planListPolicy: Record<
  "dataset" | "contributor" | "cost",
  FieldPolicy
> = {
  dataset: { permission: "human", kind: "list", isMajorTrigger: true },

  contributor: { permission: "human", kind: "list", isMajorTrigger: true },
  cost: { permission: "human", kind: "list" },
};
