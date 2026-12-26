import { Inject, Injectable } from "@nestjs/common";
import { AI_CLIENT, AiError, consumeChatStream, createChatStream, type AiFinishReason, type AiMessage, type AiModelFactory, type AiUsage } from "@/shared/ports/ai-provider.js";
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

@Injectable()
export class AiCompletion {
  constructor(@Inject(AI_CLIENT) private readonly ai: AiModelFactory) {}

  async once(params: CompletionParams): Promise<CompletionResult> {
    const contextBlock = params.context !== undefined && params.context !== "" ? `<context>\n${params.context}\n</context>\n\n` : "";
    const messages: AiMessage[] = [
      { role: "system", content: params.system },
      ...(params.history ?? []),
      { role: "user", content: `${contextBlock}${params.userMessage}` },
    ];

    try {
      return await consumeChatStream(createChatStream(this.ai, { action: params.action, messages, signal: params.signal }), params.onDelta);
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        throw new AiError({ code: "ai_aborted", message: "Request aborted", retryable: false } satisfies AiErrorDetail);
      }
      throw e;
    }
  }
}
