import { Injectable } from "@nestjs/common";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { APICallError, embedMany } from "ai";
import { config } from "@/shared/config/index.js";
import type { Embedding } from "@/shared/ports/embedding.js";

const BATCH_SIZE = 32;
const RETRY_ATTEMPTS = 3;
const RETRY_BASE_MS = 500;

const RETRYABLE_STATUS = new Set([429, 502]);

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const status = error instanceof APICallError ? error.statusCode : undefined;
      if (status === undefined || !RETRYABLE_STATUS.has(status) || attempt === RETRY_ATTEMPTS - 1) {
        throw error;
      }
      await sleep(RETRY_BASE_MS * 2 ** attempt);
    }
  }
  throw lastError;
}

@Injectable()
export class OpenRouterEmbedding implements Embedding {
  get model(): string {
    return config().files.rag.embeddingModel;
  }

  get dims(): number {
    return config().files.rag.embeddingDims;
  }

  private prefixQuery(text: string): string {
    const instruction = config().files.rag.queryInstruction;
    return instruction === "" ? text : `Instruct: ${instruction}\nQuery: ${text}`;
  }

  async embedPassages(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      out.push(...(await this.embed(texts.slice(i, i + BATCH_SIZE))));
    }
    return out;
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embed([this.prefixQuery(text)]);
    return vector;
  }

  private embed(values: string[]): Promise<number[][]> {
    const apiKey = process.env.AI_API_KEY;
    if (apiKey === undefined || apiKey === "") {
      throw new Error("AI_API_KEY is not set");
    }
    const model = createOpenRouter({ apiKey }).textEmbeddingModel(this.model, {
      extraBody: { dimensions: this.dims },
    });
    return withRetry(async () => {
      const { embeddings } = await embedMany({ model, values });
      return embeddings;
    });
  }
}
