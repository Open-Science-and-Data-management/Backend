import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";
import type { AiModelFactory } from "@/shared/ports/ai-provider.js";

const MOCK_USAGE = {
  inputTokens: { total: 100, noCache: 80, cacheRead: 20, cacheWrite: undefined },
  outputTokens: { total: 50, text: 50, reasoning: undefined },
};

interface MockPromptMessage {
  role: string;
  content: { type: string; text?: string }[];
}

const lastUserTextOf = (prompt: MockPromptMessage[]): string => {
  const lastUser = [...prompt].reverse().find((m) => m.role === "user");
  const content = lastUser?.content ?? [];
  return content
    .map((p) => (p.type === "text" ? (p.text ?? "") : ""))
    .join(" ")
    .trim();
};

/** mock factory (ai.mock = true) — ตอบ canned JSON เดิมของ MockAiClient + usage คงที่ */
export const createMockModelFactory = (): AiModelFactory => (action) =>
  new MockLanguageModelV4({
    doStream: ({ prompt }) => {
      const question = lastUserTextOf(prompt as unknown as MockPromptMessage[]).slice(0, 120);
      const text = JSON.stringify({
        note: "คำตอบจาก mock — ตั้ง ai.mock = false เพื่อใช้ OpenRouter จริง",
        action,
        question,
      });
      return Promise.resolve({
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start", id: "mock-1" },
            { type: "text-delta", id: "mock-1", delta: text.slice(0, 40) },
            { type: "text-delta", id: "mock-1", delta: text.slice(40) },
            { type: "text-end", id: "mock-1" },
            { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage: MOCK_USAGE },
          ],
        }),
      });
    },
  });
