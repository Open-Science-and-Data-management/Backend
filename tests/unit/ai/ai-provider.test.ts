// unit — port ของฝั่ง AI SDK: error mapping, usage conversion, finishReason mapping, consumeChatStream, createChatStream defaults, factory ไร้ key
import { describe, expect, it } from "vitest";
import { APICallError, RetryError } from "ai";
import { z } from "zod";
import {
  AiError,
  consumeChatObjectStream,
  consumeChatStream,
  createChatObjectStream,
  createChatStream,
  toAiErrorCode,
  toFinishReason,
  toUsage,
} from "@/shared/ports/ai-provider.js";
import { createOpenRouterModelFactory } from "@/shared/adapters/open-router/open-router-provider.js";
import { scriptedAi, textOfPrompt } from "../../helpers/scripted-ai.js";

const apiError = (status: number) =>
  new APICallError({ message: `HTTP ${String(status)}`, url: "https://x", requestBodyValues: {}, statusCode: status, isRetryable: status >= 500 });

describe("toAiErrorCode", () => {
  it.each([
    [401, "ai_auth_failed"],
    [402, "ai_payment_required"],
    [429, "ai_rate_limited"],
    [400, "ai_invalid_request"],
    [500, "ai_provider_error"],
    [502, "ai_provider_error"],
    [418, "ai_stream_error"],
  ] as const)("APICallError %i → %s", (status, expected) => {
    expect(toAiErrorCode(apiError(status))).toBe(expected);
  });

  it("AbortError → ai_aborted; error แปลกด้าม → ai_provider_error", () => {
    const abort = new DOMException("aborted", "AbortError");
    expect(toAiErrorCode(abort)).toBe("ai_aborted");
    expect(toAiErrorCode(new Error("boom"))).toBe("ai_provider_error");
  });

  it("RetryError → ยก code ของ error ตัวสุดท้าย", () => {
    const retry = new RetryError({ message: "failed after retries", reason: "maxRetriesExceeded", errors: [apiError(429)] });
    expect(toAiErrorCode(retry)).toBe("ai_rate_limited");
    expect(toAiErrorCode(new AiError({ code: "ai_network_error", message: "n", retryable: true }))).toBe("ai_network_error");
  });
});

describe("toUsage / toFinishReason", () => {
  it("usage: cacheReadTokens → cachedTokens; undefined → null", () => {
    expect(
      toUsage({
        inputTokens: 10,
        inputTokenDetails: { noCacheTokens: 8, cacheReadTokens: 2, cacheWriteTokens: undefined },
        outputTokens: 5,
        outputTokenDetails: { textTokens: 5, reasoningTokens: undefined },
        totalTokens: 15,
      }),
    ).toEqual({ promptTokens: 10, completionTokens: 5, totalTokens: 15, cachedTokens: 2 });
    expect(toUsage(undefined)).toBeNull();
    expect(
      toUsage({
        inputTokens: 3,
        inputTokenDetails: { noCacheTokens: 3, cacheReadTokens: undefined, cacheWriteTokens: undefined },
        outputTokens: 1,
        outputTokenDetails: { textTokens: 1, reasoningTokens: undefined },
        totalTokens: 4,
      }),
    ).toEqual({
      promptTokens: 3,
      completionTokens: 1,
      totalTokens: 4,
      cachedTokens: 0,
    });
  });

  it("finishReason: v7 unified → repo enum; ค่าแปลก → error", () => {
    expect(toFinishReason("stop")).toBe("stop");
    expect(toFinishReason("length")).toBe("length");
    expect(toFinishReason("tool-calls")).toBe("tool_calls");
    expect(toFinishReason("content-filter")).toBe("content_filter");
    expect(toFinishReason("mystery")).toBe("error");
  });
});

describe("consumeChatStream", () => {
  it("error part ของ stream → โยน AiError พร้อม retryable จาก code", async () => {
    const ai = scriptedAi();
    ai.error(apiError(429));
    const result = createChatStream(ai, { action: "chat", messages: [{ role: "user", content: "q" }] });
    await expect(consumeChatStream(result)).rejects.toMatchObject({
      name: "AiError",
      detail: { code: "ai_rate_limited", retryable: true },
    });
  });
});

describe("createChatStream defaults", () => {
  it("ส่ง action + model override เข้า factory และรวม signal ของ caller กับ timeout", async () => {
    const ai = scriptedAi();
    ai.answer("ok", null);
    const controller = new AbortController();
    const result = createChatStream(ai, {
      action: "vlm_caption",
      model: "custom/vlm",
      messages: [{ role: "user", content: "x" }],
      signal: controller.signal,
    });
    const { text } = await consumeChatStream(result);
    expect(text).toBe("ok");
    expect(ai.state.lastParams).toEqual({ action: "vlm_caption", model: "custom/vlm" });
  });

  it("signal ที่ abort ก่อนเริ่ม → ai_aborted (พิสูจน์ AbortSignal.any ต่อ signal caller)", async () => {
    const ai = scriptedAi();
    ai.answer("จะไม่ได้อ่าน", null);
    const controller = new AbortController();
    controller.abort();
    const run = async () => {
      const result = createChatStream(ai, { action: "chat", messages: [{ role: "user", content: "x" }], signal: controller.signal });
      await consumeChatStream(result);
    };
    await expect(run).rejects.toMatchObject({ detail: { code: "ai_aborted" } });
  });

  it("prompt รูปแบบ multipart (text+image) ผ่าน toModelMessages ได้", async () => {
    const ai = scriptedAi();
    ai.answer("caption", null);
    const result = createChatStream(ai, {
      action: "vlm_caption",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "อธิบายภาพ" },
            { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } },
          ],
        },
      ],
    });
    await consumeChatStream(result);
    expect(textOfPrompt(ai.state.lastPrompt)).toContain("อธิบายภาพ");
  });
});

describe("structured output: createChatObjectStream + consumeChatObjectStream", () => {
  const proposalSchema = z.record(z.string(), z.unknown());

  it("JSON text ผ่าน schema → object + usage + finishReason + delta ยังไหล", async () => {
    const ai = scriptedAi();
    ai.answer('{"title":"แผน"}', { promptTokens: 7, completionTokens: 3, cachedTokens: 1 });
    const deltas: string[] = [];
    const result = await consumeChatObjectStream(
      createChatObjectStream(ai, { action: "analyze_proposal", messages: [{ role: "user", content: "วิเคราะห์" }], schema: proposalSchema }),
      (t) => {
        deltas.push(t);
      },
    );
    expect(result).toEqual({
      object: { title: "แผน" },
      objectError: null,
      text: '{"title":"แผน"}',
      finishReason: "stop",
      usage: { promptTokens: 7, completionTokens: 3, totalTokens: 10, cachedTokens: 1 },
    });
    expect(deltas).toEqual(['{"title":"แผน"}']);
    expect(ai.state.lastParams?.action).toBe("analyze_proposal");
  });

  it("text ไม่ใช่ JSON → object null + objectError ai_provider_error (usage/text ยังครบ)", async () => {
    const ai = scriptedAi();
    ai.answer("ตอบเป็นร้อยแก้ว", { promptTokens: 5, completionTokens: 2, cachedTokens: 0 });
    const result = await consumeChatObjectStream(
      createChatObjectStream(ai, { action: "analyze_proposal", messages: [{ role: "user", content: "วิเคราะห์" }], schema: proposalSchema }),
    );
    expect(result.object).toBeNull();
    expect(result.objectError).toBeInstanceOf(AiError);
    expect(result.objectError?.detail).toMatchObject({ code: "ai_provider_error", retryable: false });
    expect(result.text).toBe("ตอบเป็นร้อยแก้ว");
    expect(result.usage).toEqual({ promptTokens: 5, completionTokens: 2, totalTokens: 7, cachedTokens: 0 });
  });

  it("signal abort ก่อนเริ่ม → โยน ai_aborted เหมือน consumeChatStream", async () => {
    const ai = scriptedAi();
    ai.answer("{}", null);
    const controller = new AbortController();
    controller.abort();
    const run = () =>
      consumeChatObjectStream(
        createChatObjectStream(ai, { action: "chat", messages: [{ role: "user", content: "x" }], schema: proposalSchema, signal: controller.signal }),
      );
    await expect(run).rejects.toMatchObject({ detail: { code: "ai_aborted" } });
  });
});

describe("createOpenRouterModelFactory (ไม่ยิงเน็ต)", () => {
  it("ไม่มี AI_API_KEY → โยน ai_auth_failed โดยไม่ยิง request", async () => {
    const factory = createOpenRouterModelFactory("");
    const run = async () => {
      const result = createChatStream(factory, { action: "chat", messages: [{ role: "user", content: "x" }] });
      await consumeChatStream(result);
    };
    await expect(run).rejects.toMatchObject({ detail: { code: "ai_auth_failed" } });
  });
});
