export const AI_ACTIONS = ["chat", "suggest", "regenerate-field", "generate-tasks", "checklist"] as const;
export type AiAction = (typeof AI_ACTIONS)[number];
