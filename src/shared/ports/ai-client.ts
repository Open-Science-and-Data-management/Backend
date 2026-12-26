import type { AiErrorDetail } from "@/shared/contracts/ai.js";

export type AiContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type AiMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | AiContentPart[] }
  | { role: "assistant"; content: string | null };

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;

  cachedTokens: number;
}

export type AiFinishReason = "stop" | "tool_calls" | "length" | "content_filter" | "error";

export type AiStreamChunk =
  | { type: "delta"; text: string }
  | { type: "assistant_message"; content: string | null }
  | { type: "finish"; finishReason: AiFinishReason; usage: AiUsage | null };

export interface AiCompleteParams {
  action: string;

  model?: string;
  messages: AiMessage[];
  signal?: AbortSignal;
}

export interface AiClient {
  complete(params: AiCompleteParams): AsyncIterable<AiStreamChunk>;
}

export class AiError extends Error {
  readonly detail: AiErrorDetail;

  constructor(detail: AiErrorDetail) {
    super(detail.message);
    this.name = "AiError";
    this.detail = detail;
  }
}

export const AI_CLIENT = Symbol("AI_CLIENT");
