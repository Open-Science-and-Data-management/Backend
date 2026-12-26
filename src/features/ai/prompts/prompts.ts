import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { AI_ACTIONS } from "../actions.js";

const raw: unknown = parse(readFileSync(new URL("./prompts.yaml", import.meta.url), "utf8"));

const shape = raw as {
  systems?: Record<string, string>;
  default_user_messages?: Record<string, string>;
};

const systems = shape.systems ?? {};

const PROMPT_KEYS = [...AI_ACTIONS, "analyze_proposal", "rag_chat"] as const;
type PromptKey = (typeof PROMPT_KEYS)[number];
for (const key of PROMPT_KEYS) {
  const text = systems[key];
  if (typeof text !== "string" || text.trim() === "") throw new Error(`prompts.yaml: missing systems.${key}`);
}
const defaultUserMessages = shape.default_user_messages ?? {};
for (const [key, text] of Object.entries(defaultUserMessages)) {
  if (typeof text !== "string" || text.trim() === "") throw new Error(`prompts.yaml: empty default_user_messages.${key}`);
}

export const prompts: {
  systems: Record<PromptKey, string>;
  defaultUserMessages: Record<string, string>;
} = {
  systems,
  defaultUserMessages,
};
