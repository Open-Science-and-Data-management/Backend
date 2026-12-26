import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { AI_CLIENT, AiError, consumeChatObjectStream, consumeChatStream, createChatObjectStream, createChatStream, type AiFinishReason, type AiMessage, type AiModelFactory, type AiUsage } from "@/shared/ports/ai-provider.js";
import type { AiErrorDetail } from "@/shared/contracts/ai.js";

export interface CompletionParams {
  action: string;

  system: string;
  context?: string;
  history?: AiMessage[];
  userMessage: string;
  signal?: AbortSignal;
  onDelta?: (text: string) => void | Promise<void>;
}

export interface CompletionResult {
  text: string;
  finishReason: AiFinishReason;
  usage: AiUsage | null;
}

export interface StructuredCompletionParams<S extends z.ZodType> extends CompletionParams {
  schema: S;
}

export interface StructuredCompletionResult<T> extends CompletionResult {
  /** null เมื่อ objectError !== null */
  object: T | null;
  objectError: AiError | null;
}

@Injectable()
export class AiCompletion {
  constructor(@Inject(AI_CLIENT) private readonly ai: AiModelFactory) {}

  private buildMessages(params: CompletionParams): AiMessage[] {
    const contextBlock = params.context !== undefined && params.context !== "" ? `<context>\n${params.context}\n</context>\n\n` : "";
    return [
      { role: "system", content: params.system },
      ...(params.history ?? []),
      { role: "user", content: `${contextBlock}${params.userMessage}` },
    ];
  }

  async once(params: CompletionParams): Promise<CompletionResult> {
    try {
      return await consumeChatStream(createChatStream(this.ai, { action: params.action, messages: this.buildMessages(params), signal: params.signal }), params.onDelta);
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        throw new AiError({ code: "ai_aborted", message: "Request aborted", retryable: false } satisfies AiErrorDetail);
      }
      throw e;
    }
  }

  /** เหมือน once() แต่ได้ object ที่ validate ตาม schema แล้ว — object พัง → objectError (ไม่โยน) */
  async onceStructured<S extends z.ZodType>(params: StructuredCompletionParams<S>): Promise<StructuredCompletionResult<z.infer<S>>> {
    try {
      return await consumeChatObjectStream(
        createChatObjectStream(this.ai, { action: params.action, messages: this.buildMessages(params), schema: params.schema, signal: params.signal }),
        params.onDelta,
      );
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        throw new AiError({ code: "ai_aborted", message: "Request aborted", retryable: false } satisfies AiErrorDetail);
      }
      throw e;
    }
  }
}
