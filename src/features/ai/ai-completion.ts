// AiCompletion — single-shot completion ครอบ AI_CLIENT: system + context + คำถาม → { text, usage, finishReason }
// ผู้บริโภค: rag-chat (chat) และ analyze-single-shot (analyze-proposal) — ไม่มี tool-calling
import { Inject, Injectable } from "@nestjs/common";
import { AI_CLIENT } from "@/shared/ports/ai-client.js";
import type { AiErrorDetail } from "@/shared/contracts/ai.js";
import { AiError } from "@/shared/ports/ai-client.js";
import type { AiClient, AiFinishReason, AiMessage, AiUsage } from "@/shared/ports/ai-client.js";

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
  constructor(@Inject(AI_CLIENT) private readonly client: AiClient) {}

  async once(params: CompletionParams): Promise<CompletionResult> {
    const contextBlock = params.context !== undefined && params.context !== "" ? `<context>\n${params.context}\n</context>\n\n` : "";
    const messages: AiMessage[] = [
      { role: "system", content: params.system },
      ...(params.history ?? []),
      { role: "user", content: `${contextBlock}${params.userMessage}` },
    ];

    let text = "";
    let finishReason: AiFinishReason = "stop";
    let usage: AiUsage | null = null;
    try {
      for await (const chunk of this.client.complete({ action: params.action, messages, signal: params.signal })) {
        if (chunk.type === "delta") {
          text += chunk.text;
          await params.onDelta?.(chunk.text);
        }
        else if (chunk.type === "finish") {
          finishReason = chunk.finishReason;
          usage = chunk.usage;
        }
      }
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        throw new AiError({ code: "ai_aborted", message: "Request aborted", retryable: false } satisfies AiErrorDetail);
      }
      throw e;
    }
    return { text, finishReason, usage };
  }
}
