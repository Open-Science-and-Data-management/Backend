import { APICallError, NoObjectGeneratedError, NoOutputGeneratedError, Output, RetryError, streamText, type LanguageModel, type LanguageModelUsage, type ModelMessage } from "ai";
import type { z } from "zod";
import type { AiErrorDetail, AiErrorCode } from "@/shared/contracts/ai.js";

export const AI_CLIENT = Symbol("AI_CLIENT");

/** คืน LanguageModel ตาม action (หรือ model override) — caller ใช้กับ streamText/generateText ของ SDK ตรง ๆ */
export type AiModelFactory = (action: string, model?: string) => LanguageModel;

export type AiUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;

  cachedTokens: number;
};

export type AiFinishReason = "stop" | "tool_calls" | "length" | "content_filter" | "error";

export type AiContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type AiMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | AiContentPart[] }
  | { role: "assistant"; content: string | null };

export class AiError extends Error {
  readonly detail: AiErrorDetail;

  constructor(detail: AiErrorDetail) {
    super(detail.message);
    this.name = "AiError";
    this.detail = detail;
  }
}


/** SDK error → AiErrorCode ของ HTTP contract (contracts/ai.ts) — คงความหมายเดิมจาก open-router-client */
export const toAiErrorCode = (e: unknown): AiErrorCode => {
  if (NoObjectGeneratedError.isInstance(e) || NoOutputGeneratedError.isInstance(e)) return "ai_provider_error";
  if (e instanceof AiError) return e.detail.code;
  if (e instanceof Error && e.name === "AbortError") return "ai_aborted";
  if (APICallError.isInstance(e)) {
    const status = e.statusCode ?? 0;
    if (status === 401) return "ai_auth_failed";
    if (status === 402) return "ai_payment_required";
    if (status === 429) return "ai_rate_limited";
    if (status === 400) return "ai_invalid_request";
    if (status >= 500) return "ai_provider_error";
    return "ai_stream_error";
  }
  if (RetryError.isInstance(e)) {
    const last = e.errors.at(-1);
    return last !== undefined ? toAiErrorCode(last) : "ai_provider_error";
  }
  return "ai_provider_error";
};

/** error ใด ๆ (มักมาจาก stream `error` part) → AiError ของ port */
export const toAiError = (e: unknown): AiError => {
  if (e instanceof AiError) return e;
  const code = toAiErrorCode(e);
  const message = e instanceof Error && e.message !== "" ? e.message : `AI provider error: ${String(e)}`;
  return new AiError({ code, message, retryable: code === "ai_rate_limited" || code === "ai_network_error" });
};

/** usage แบบ normalize ของ AI SDK v7 → AiUsage ของ repo (cached มาจาก cacheReadTokens) */
export const toUsage = (u: LanguageModelUsage | undefined): AiUsage | null => {
  if (u === undefined) return null;
  return {
    promptTokens: u.inputTokens ?? 0,
    completionTokens: u.outputTokens ?? 0,
    totalTokens: u.totalTokens ?? 0,
    cachedTokens: u.inputTokenDetails.cacheReadTokens ?? 0,
  };
};

export const toFinishReason = (reason: string): AiFinishReason => {
  if (reason === "stop" || reason === "length") return reason;
  if (reason === "tool-calls") return "tool_calls";
  if (reason === "content-filter") return "content_filter";
  return "error";
};

/** AiMessage (repo shape) → ModelMessage (SDK shape) — image_url → image part */
export const toModelMessages = (messages: AiMessage[]): ModelMessage[] =>
  messages.map((m): ModelMessage => {
    switch (m.role) {
      case "system":
        return { role: "system", content: m.content };
      case "user":
        return {
          role: "user",
          content:
            typeof m.content === "string"
              ? m.content
              : m.content.map((p) => (p.type === "text" ? { type: "text", text: p.text } : { type: "image", image: p.image_url.url })),
        };
      case "assistant":
        return { role: "assistant", content: m.content ?? "" };
    }
  });

export interface ChatStreamParams {
  action: string;
  model?: string;
  messages: AiMessage[];
  signal?: AbortSignal;
}

/** defaults ร่วมของทุก helper: model mapping ผ่าน factory, maxRetries 2, timeout 120s (รวมกับ signal ของ caller)
 *  system message ต้องแยกออกเป็น option `instructions` (v7 ห้าม system role ใน messages) */
const chatCallOptions = (factory: AiModelFactory, params: ChatStreamParams) => {
  const timeout = AbortSignal.timeout(120_000);
  const abortSignal = params.signal !== undefined ? AbortSignal.any([params.signal, timeout]) : timeout;
  const system = params.messages.find((m) => m.role === "system");
  const rest = params.messages.filter((m) => m.role !== "system");
  return {
    model: factory(params.action, params.model),
    instructions: system?.role === "system" ? system.content : undefined,
    messages: toModelMessages(rest),
    abortSignal,
    maxRetries: 2,
  };
};

export const createChatStream = (factory: AiModelFactory, params: ChatStreamParams) => streamText(chatCallOptions(factory, params));

export interface ChatObjectParams<S extends z.ZodType> {
  action: string;
  model?: string;
  messages: AiMessage[];
  schema: S;
  signal?: AbortSignal;
}

/** structured output: streamText + Output.object(schema) — object สุดท้ายถูก SDK validate ตาม schema */
export const createChatObjectStream = <S extends z.ZodType>(factory: AiModelFactory, params: ChatObjectParams<S>) =>
  streamText({ ...chatCallOptions(factory, params), output: Output.object({ schema: params.schema, name: params.action }) });

/** structural contract ที่ consumeChatStream ต้องการจากผลลัพธ์ของ streamText */
export type ChatStreamPart = { type: string; text?: string; error?: unknown };

export interface ChatStreamLike {
  fullStream: AsyncIterable<ChatStreamPart>;
  finishReason: PromiseLike<string>;
  usage: PromiseLike<LanguageModelUsage>;
}

/** consume fullStream → { text, finishReason, usage }; error/abort part → โยน AiError */
export const consumeChatStream = async (
  result: ChatStreamLike,
  onDelta?: (text: string) => void | Promise<void>,
): Promise<{ text: string; finishReason: AiFinishReason; usage: AiUsage | null }> => {
  let text = "";
  for await (const part of result.fullStream) {
    if (part.type === "text-delta" && typeof part.text === "string") {
      text += part.text;
      await onDelta?.(part.text);
    } else if (part.type === "abort") {
      throw new AiError({ code: "ai_aborted", message: "Request aborted", retryable: false });
    } else if (part.type === "error") {
      throw toAiError(part.error);
    }
  }
  return { text, finishReason: toFinishReason(await result.finishReason), usage: toUsage(await result.usage) };
};

export interface ChatObjectResult<T> {
  /** null เมื่อ objectError !== null (parse/validate ไม่ผ่าน หรือไม่มี output จาก step สุดท้าย) */
  object: T | null;
  objectError: AiError | null;
  text: string;
  finishReason: AiFinishReason;
  usage: AiUsage | null;
}

/** consume fullStream เหมือน consumeChatStream แล้วอ่าน result.output (validated)
 *  object ไม่ผ่าน → ไม่โยน แต่คืน objectError (caller เลือกได้ว่าจะ throw หรือ degrade เช่น SSE error event) */
export const consumeChatObjectStream = async <T>(
  result: ChatStreamLike & { output: PromiseLike<T> },
  onDelta?: (text: string) => void | Promise<void>,
): Promise<ChatObjectResult<T>> => {
  const base = await consumeChatStream(result, onDelta);
  try {
    return { ...base, object: await result.output, objectError: null };
  } catch (e) {
    return { ...base, object: null, objectError: toAiError(e) };
  }
};
