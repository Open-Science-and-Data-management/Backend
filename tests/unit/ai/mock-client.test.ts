// unit — mock model factory (ai.mock = true): canned JSON + usage คงที่, multipart ตัดเอา text part
import { describe, expect, it } from "vitest";
import { streamText } from "ai";
import { createMockModelFactory } from "@/shared/adapters/mock-ai/mock-language-model.js";

const collect = async (params: Parameters<typeof streamText>[0]) => {
  const result = streamText(params);
  let text = "";
  const deltas: string[] = [];
  for await (const part of result.stream) {
    if (part.type === "text-delta") {
      text += part.text;
      deltas.push(part.text);
    }
  }
  return { text, deltas, usage: await result.usage, finishReason: await result.finishReason };
};

describe("mock-language-model factory", () => {
  it("ตอบ canned JSON (delta หลายชิ้น) + usage คงที่ (100/50/150, cached 20)", async () => {
    const { text, deltas, usage, finishReason } = await collect({
      model: createMockModelFactory()("rag_chat"),
      messages: [{ role: "user", content: "สวัสดี" }],
    });
    expect(deltas.length).toBeGreaterThanOrEqual(2);
    const parsed: unknown = JSON.parse(text);
    expect(parsed).toBeTypeOf("object");
    if (parsed === null || typeof parsed !== "object" || !("action" in parsed) || !("question" in parsed)) {
      throw new Error(`mock canned JSON ไม่ตรงรูป: ${text}`);
    }
    expect(parsed.action).toBe("rag_chat");
    expect(parsed.question).toBe("สวัสดี");
    expect(usage).toMatchObject({ inputTokens: 100, outputTokens: 50, totalTokens: 150 });
    expect(usage.inputTokenDetails.cacheReadTokens).toBe(20);
    expect(finishReason).toBe("stop");
  });

  it("user content เป็น multipart (VLM caption) — canned ตัดเอา text part", async () => {
    const { text } = await collect({
      model: createMockModelFactory()("vlm_caption"),
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "อธิบายภาพกรอบการวิจัย" },
            { type: "image", image: "data:image/png;base64,iVBORw0KGgo=" },
          ],
        },
      ],
    });
    const parsed: unknown = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || !("action" in parsed) || !("question" in parsed)) {
      throw new Error(`mock canned JSON ไม่ตรงรูป: ${text}`);
    }
    expect(parsed.action).toBe("vlm_caption");
    expect(parsed.question).toContain("อธิบายภาพกรอบการวิจัย");
  });
});
