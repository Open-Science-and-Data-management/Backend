// unit — AiCompletion.once(): รวม delta chunks เป็น text, ดึง usage จาก finish, ส่ง abort ต่อเป็น AiError(ai_aborted)
import { describe, expect, it } from "vitest";
import { AiCompletion } from "@/features/ai/ai-completion.js";
import { AiError } from "@/shared/ports/ai-client.js";
import type { AiClient, AiCompleteParams, AiMessage, AiStreamChunk } from "@/shared/ports/ai-client.js";

function scripted(chunks: AiStreamChunk[], seen: AiCompleteParams[] = []): AiClient {
  return {
    // eslint-disable-next-line @typescript-eslint/require-await
    async *complete(params) {
      seen.push(params);
      yield* chunks;
    },
  };
}

function once(chunks: AiStreamChunk[], seen: AiCompleteParams[] = []) {
  const completion = new AiCompletion(scripted(chunks, seen));
  return completion.once({
    action: "chat",
    system: "คุณคือผู้ช่วยตอบจากเอกสาร",
    context: "หัวข้อ 1: ขอบเขตการวิจัย\nหัวข้อ 2: ประโยชน์",
    userMessage: "สรุปขอบเขตการวิจัยสั้น ๆ",
  });
}

describe("AiCompletion.once", () => {
  it("รวม delta chunks เป็น text และคืน usage + finishReason จาก finish chunk", async () => {
    const result = await once([
      { type: "delta", text: "สวัสดี" },
      { type: "delta", text: " ครับ" },
      { type: "finish", finishReason: "stop", usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, cachedTokens: 2 } },
    ]);
    expect(result).toEqual({
      text: "สวัสดี ครับ",
      finishReason: "stop",
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, cachedTokens: 2 },
    });
  });

  it("ไม่มี finish usage → usage เป็น null แต่ยังคืน text", async () => {
    const result = await once([
      { type: "delta", text: "คำตอบ" },
      { type: "finish", finishReason: "length", usage: null },
    ]);
    expect(result.text).toBe("คำตอบ");
    expect(result.finishReason).toBe("length");
    expect(result.usage).toBeNull();
  });

  it("ส่ง messages = [system, user] โดย user มี context ครอบก่อนคำถาม", async () => {
    const seen: AiCompleteParams[] = [];
    await once([{ type: "finish", finishReason: "stop", usage: null }], seen);
    expect(seen).toHaveLength(1);
    expect(seen[0].action).toBe("chat");
    const messages: AiMessage[] = seen[0].messages;
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ role: "system", content: "คุณคือผู้ช่วยตอบจากเอกสาร" });
    expect(messages[1].role).toBe("user");
    if (messages[1].role !== "user" || typeof messages[1].content !== "string") throw new Error("user content ต้องเป็น string");
    expect(messages[1].content).toContain("หัวข้อ 2: ประโยชน์");
    expect(messages[1].content).toContain("สรุปขอบเขตการวิจัยสั้น ๆ");
    expect(messages[1].content.indexOf("หัวข้อ 1")).toBeLessThan(messages[1].content.indexOf("สรุปขอบเขต"));
  });

  it("ไม่มี context → user message เป็นคำถามล้วน", async () => {
    const seen: AiCompleteParams[] = [];
    const completion = new AiCompletion(scripted([{ type: "finish", finishReason: "stop", usage: null }], seen));
    await completion.once({ action: "chat", system: "sys", userMessage: "ถามเปล่า ๆ" });
    const user = seen[0].messages[1];
    expect(user.role === "user" && user.content === "ถามเปล่า ๆ").toBe(true);
  });

  it("client โยน AiError(ai_aborted) → ไหลต่อถ้า caller", async () => {
    const completion = new AiCompletion({
      // eslint-disable-next-line @typescript-eslint/require-await
      async *complete() {
        throw new AiError({ code: "ai_aborted", message: "Request aborted", retryable: false });
      },
    });
    await expect(
      completion.once({ action: "chat", system: "s", userMessage: "q", signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AiError", detail: { code: "ai_aborted" } });
  });
});
