// unit — AiCompletion.once(): รวม text-delta เป็น text, ดึง usage จาก finish part, abort → ai_aborted
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AiCompletion } from "@/features/ai/ai-completion.js";
import { AiError } from "@/shared/ports/ai-provider.js";
import { scriptedAi, textOfPrompt, type ScriptedAi } from "../../helpers/scripted-ai.js";

function once(ai: ScriptedAi, overrides: Partial<Parameters<AiCompletion["once"]>[0]> = {}) {
  const completion = new AiCompletion(ai);
  return completion.once({
    action: "chat",
    system: "คุณคือผู้ช่วยตอบจากเอกสาร",
    context: "หัวข้อ 1: ขอบเขตการวิจัย\nหัวข้อ 2: ประโยชน์",
    userMessage: "สรุปขอบเขตการวิจัยสั้น ๆ",
    ...overrides,
  });
}

describe("AiCompletion.onceStructured", () => {
  const schema = z.record(z.string(), z.unknown());

  it("คืน object ที่ validate แล้ว + usage/finishReason, onDelta ยังทำงาน", async () => {
    const ai = scriptedAi();
    ai.answer('{"title":"แผนงาน"}', { promptTokens: 3, completionTokens: 2, cachedTokens: 0 });
    const deltas: string[] = [];
    const completion = new AiCompletion(ai);
    const result = await completion.onceStructured({
      action: "analyze_proposal",
      system: "sys",
      userMessage: "วิเคราะห์",
      schema,
      onDelta: (t) => {
        deltas.push(t);
      },
    });
    expect(result.object).toEqual({ title: "แผนงาน" });
    expect(result.objectError).toBeNull();
    expect(result.finishReason).toBe("stop");
    expect(result.usage).toEqual({ promptTokens: 3, completionTokens: 2, totalTokens: 5, cachedTokens: 0 });
    expect(deltas).toEqual(['{"title":"แผนงาน"}']);
    expect(ai.state.lastPrompt[0]).toEqual({ role: "system", content: "sys" });
  });

  it("โมเดลตอบไม่เป็น JSON → object null + objectError ai_provider_error (ไม่โยน)", async () => {
    const ai = scriptedAi();
    ai.answer("ร้อยแก้วล้วน ๆ", null);
    const completion = new AiCompletion(ai);
    const result = await completion.onceStructured({ action: "analyze_proposal", system: "sys", userMessage: "x", schema });
    expect(result.object).toBeNull();
    expect(result.objectError?.detail.code).toBe("ai_provider_error");
  });
});

describe("AiCompletion.once", () => {
  it("รวม text-delta เป็น text และคืน usage + finishReason จาก finish part", async () => {
    const ai = scriptedAi();
    ai.answer("สวัสดี ครับ", { promptTokens: 10, completionTokens: 5, cachedTokens: 2 });
    const result = await once(ai);
    expect(result).toEqual({
      text: "สวัสดี ครับ",
      finishReason: "stop",
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, cachedTokens: 2 },
    });
  });

  it("โมเดลไม่รายงาน usage → SDK normalize เป็น 0 แต่ยังคืน text + finishReason", async () => {
    const ai = scriptedAi();
    ai.answer("คำตอบ", null, "length");
    const result = await once(ai);
    expect(result.text).toBe("คำตอบ");
    expect(result.finishReason).toBe("length");
    expect(result.usage).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 });
  });

  it("ส่ง messages = [system, user] โดย user มี context ครอบก่อนคำถาม", async () => {
    const ai = scriptedAi();
    ai.answer("", null);
    await once(ai);
    expect(ai.state.lastParams?.action).toBe("chat");
    expect(ai.state.lastPrompt).toHaveLength(2);
    expect(ai.state.lastPrompt[0]).toEqual({ role: "system", content: "คุณคือผู้ช่วยตอบจากเอกสาร" });
    const prompt = textOfPrompt(ai.state.lastPrompt);
    expect(prompt).toContain("หัวข้อ 2: ประโยชน์");
    expect(prompt).toContain("สรุปขอบเขตการวิจัยสั้น ๆ");
    expect(prompt.indexOf("หัวข้อ 1")).toBeLessThan(prompt.indexOf("สรุปขอบเขต"));
  });

  it("onDelta ได้รับ delta รายชิ้น", async () => {
    const ai = scriptedAi();
    ai.answer("ทั้งหมด", null);
    const deltas: string[] = [];
    await once(ai, { onDelta: (t) => { deltas.push(t); } });
    expect(deltas).toEqual(["ทั้งหมด"]);
  });

  it("signal ยกเลิกก่อนเรียก → ai_aborted", async () => {
    const ai = scriptedAi();
    const completion = new AiCompletion(ai);
    await expect(
      completion.once({ action: "chat", system: "s", userMessage: "q", signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AiError", detail: { code: "ai_aborted" } });
  });

  it("error กลาง stream → โยน AiError ตาม code", async () => {
    const ai = scriptedAi();
    ai.error(new AiError({ code: "ai_rate_limited", message: "ช้าลงนิด", retryable: true }));
    const completion = new AiCompletion(ai);
    await expect(completion.once({ action: "chat", system: "s", userMessage: "q" })).rejects.toMatchObject({
      name: "AiError",
      detail: { code: "ai_rate_limited", retryable: true },
    });
  });
});
