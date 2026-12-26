// helper — ScriptedAi: AiModelFactory ปลอมสำหรับ integration tests (แทน ScriptedClient เดิม)
// บันทึก calls / lastParams / lastPrompt และสตรีมคำตอบที่ script ไว้ผ่าน MockLanguageModelV4
import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream, type ModelMessage } from "ai";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { AiModelFactory } from "@/shared/ports/ai-provider.js";

export interface ScriptedUsage {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
}

interface ScriptedState {
  calls: number;
  lastParams: { action: string; model?: string } | null;
  lastPrompt: ModelMessage[];
  lastFinishReason: "stop" | "length" | "tool-calls" | "content-filter" | "error";
  responses: (() => { text: string; usage: ScriptedUsage | null })[];
}

const toV4Usage = (u: ScriptedUsage) => ({
  inputTokens: {
    total: u.promptTokens,
    noCache: u.promptTokens - u.cachedTokens,
    cacheRead: u.cachedTokens > 0 ? u.cachedTokens : undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: u.completionTokens, text: u.completionTokens, reasoning: undefined },
});

const ZERO_USAGE = toV4Usage({ promptTokens: 0, completionTokens: 0, cachedTokens: 0 });

export const textOfPrompt = (messages: ModelMessage[]): string =>
  messages
    .map((m) => {
      if (m.role === "user" || m.role === "system" || m.role === "assistant") {
        return typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join(" ");
      }
      return "";
    })
    .join("\n");

export interface ScriptedAi extends AiModelFactory {
  readonly calls: number;
  readonly lastParams: { action: string; model?: string } | null;
  state: ScriptedState;
  /** script คำตอบถัดไป: delta เดียว + finish (default stop) */
  answer(text: string, usage: ScriptedUsage | null, finishReason?: ScriptedState["lastFinishReason"]): void;
  /** script คำตอบถัดไป: โยน error กลาง stream */
  error(e: unknown): void;
}

export const scriptedAi = (): ScriptedAi => {
  const state: ScriptedState = { calls: 0, lastParams: null, lastPrompt: [], lastFinishReason: "stop", responses: [] };
  const ai = ((action: string, model?: string) => {
    state.calls += 1;
    state.lastParams = { action, model };
    const produce = state.responses.shift() ?? (() => ({ text: "", usage: null }));
    return new MockLanguageModelV4({
      doStream: ({ prompt }) => {
        state.lastPrompt = prompt;
        const { text, usage } = produce();
        const chunks: LanguageModelV4StreamPart[] = [];
        if (text !== "") {
          chunks.push(
            { type: "text-start", id: "s1" },
            { type: "text-delta", id: "s1", delta: text },
            { type: "text-end", id: "s1" },
          );
        }
        chunks.push({
          type: "finish",
          finishReason: { unified: state.lastFinishReason, raw: undefined },
          usage: usage === null ? ZERO_USAGE : toV4Usage(usage),
        });
        return Promise.resolve({ stream: simulateReadableStream({ chunks }) });
      },
    });
  }) as unknown as ScriptedAi;
  ai.state = state;
  Object.defineProperty(ai, "calls", { get: () => state.calls });
  Object.defineProperty(ai, "lastParams", { get: () => state.lastParams });
  ai.answer = (text: string, usage: ScriptedUsage | null, finishReason?: ScriptedState["lastFinishReason"]) => {
    state.responses.push(() => {
      state.lastFinishReason = finishReason ?? "stop";
      return { text, usage };
    });
  };
  ai.error = (e) =>
    state.responses.push(() => {
      throw e;
    });
  return ai;
};

