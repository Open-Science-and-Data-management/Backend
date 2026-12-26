import { Injectable } from "@nestjs/common";
import type { AiClient, AiCompleteParams, AiStreamChunk } from "@/shared/ports/ai-client.js";

const MOCK_USAGE = { promptTokens: 100, completionTokens: 50, totalTokens: 150, cachedTokens: 20 };

@Injectable()
export class MockAiClient implements AiClient {
  async *complete(params: AiCompleteParams): AsyncIterable<AiStreamChunk> {
    const lastUser = [...params.messages].reverse().find((m) => m.role === "user");

    const lastUserText =
      typeof lastUser?.content === "string"
        ? lastUser.content
        : (lastUser?.content ?? []).filter((p) => p.type === "text").map((p) => p.text).join(" ");
    const text = JSON.stringify({
      note: "คำตอบจาก mock — ตั้ง ai.mock = false เพื่อใช้ OpenRouter จริง",
      action: params.action,
      question: lastUserText.slice(0, 120),
    });
    yield { type: "delta", text: text.slice(0, 40) };
    yield { type: "delta", text: text.slice(40) };
    yield { type: "assistant_message", content: text };
    yield { type: "finish", finishReason: "stop", usage: MOCK_USAGE };
  }
}
