import { describe, expect, it } from "vitest";
import { MockAiClient } from "@/shared/adapters/mock-ai/mock-ai-client.js";
import type { AiStreamChunk } from "@/shared/ports/ai-client.js";

describe("MockAiClient", () => {
  it("ตอบ canned JSON (delta หลายชิ้น) + usage คงที่", async () => {
    const chunks = await collect(new MockAiClient().complete({ action: "rag_chat", messages: [{ role: "user", content: "สวัสดี" }] }));
    const deltas = chunks.filter((c) => c.type === "delta");
    expect(deltas.length).toBeGreaterThanOrEqual(2);
    const final = chunks.find((c): c is Extract<AiStreamChunk, { type: "assistant_message" }> => c.type === "assistant_message");
    if (final === undefined) throw new Error("mock ไม่คืนคำตอบสุดท้าย");
    let parsed: unknown;
    expect(() => {
      parsed = JSON.parse(final.content ?? "null");
    }).not.toThrow();
    expect(parsed).toBeTypeOf("object");
    expect(chunks.at(-1)).toMatchObject({ type: "finish", finishReason: "stop", usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150, cachedTokens: 20 } });
  });

  it("user content เป็น multipart (VLM caption) — canned ตัดเอา text part", async () => {
    const chunks = await collect(
      new MockAiClient().complete({
        action: "vlm_caption",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "อธิบายภาพกรอบการวิจัย" },
              { type: "image_url", image_url: { url: "data:image/png;base64,iVBOR" } },
            ],
          },
        ],
      }),
    );
    const final = chunks.find((c): c is Extract<AiStreamChunk, { type: "assistant_message" }> => c.type === "assistant_message");
    expect(final?.content).toContain("อธิบายภาพกรอบการวิจัย");
    expect(chunks.at(-1)).toMatchObject({ type: "finish", finishReason: "stop", usage: { promptTokens: 100 } });
  });
});

async function collect(iterable: AsyncIterable<AiStreamChunk>): Promise<AiStreamChunk[]> {
  const chunks: AiStreamChunk[] = [];
  for await (const c of iterable) chunks.push(c);
  return chunks;
}
