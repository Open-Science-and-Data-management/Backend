import { Injectable } from "@nestjs/common";
import { config } from "@/shared/config/index.js";
import type { Embedding } from "@/shared/ports/embedding.js";
import type { PretrainedModelOptions } from "@huggingface/transformers";

type Tensor = { tolist: () => unknown; dims: number[] };
type Tokenizer = (
  texts: string[],
  options: { padding: true; truncation: true; max_length: number },
) => Promise<{ input_ids: Tensor; attention_mask: Tensor }>;
type Model = (inputs: {
  input_ids: Tensor;
  attention_mask: Tensor;
}) => Promise<{ last_hidden_state: Tensor }>;
type Session = { tokenizer: Tokenizer; model: Model };

const QUERY_INSTRUCTION =
  "Given a user question, retrieve relevant passages from a university research proposal document that answer the question";

const E5_MAX_TOKENS = 512;
const BATCH_SIZE = 8;

function isE5(model: string): boolean {
  return model.toLowerCase().includes("e5");
}

function prefixText(text: string, isQuery: boolean): string {
  return isE5(config().files.rag.embeddingModel)
    ? `${isQuery ? "query: " : "passage: "}${text}`
    : isQuery
      ? `Instruct: ${QUERY_INSTRUCTION}\nQuery:${text}`
      : text;
}

function effectiveMaxTokens(): number {
  const cap = config().files.rag.embeddingMaxTokens;
  return isE5(config().files.rag.embeddingModel) ? Math.min(cap, E5_MAX_TOKENS) : cap;
}

async function loadSession(device: "cuda" | "cpu"): Promise<Session> {
  const model = config().files.rag.embeddingModel;
  const { AutoTokenizer, AutoModel } = await import("@huggingface/transformers");
  const opts: PretrainedModelOptions =
    device === "cuda" ? { dtype: "fp16", device } : { dtype: "q8", device: "cpu" };
  const [tokenizer, net] = await Promise.all([
    AutoTokenizer.from_pretrained(model),
    AutoModel.from_pretrained(model, opts),
  ]);
  return { tokenizer: tokenizer as unknown as Tokenizer, model: net as unknown as Model };
}

function poolToVectors(hidden: number[][][], mask: number[][] | bigint[][], lastToken: boolean): number[][] {
  return hidden.map((rows, b) => {
    const m = mask[b].map(Number);
    let vec: number[];
    if (lastToken) {
      vec = rows[m.lastIndexOf(1)] ?? rows[0];
    } else {
      const len = mask[b].length;
      vec = new Array<number>(rows[0].length).fill(0);
      let count = 0;
      for (let i = 0; i < len; i += 1) {
        if (m[i] !== 1) continue;
        count += 1;
        const row = rows[i];
        for (let j = 0; j < row.length; j += 1) vec[j] += row[j];
      }
      if (count > 0) for (let j = 0; j < vec.length; j += 1) vec[j] /= count;
    }
    let norm = 0;
    for (const v of vec) norm += v * v;
    norm = Math.sqrt(norm) || 1;
    return vec.map((v) => v / norm);
  });
}

@Injectable()
export class TransformersEmbedding implements Embedding {
  private session: Promise<Session> | undefined;
  private cudaActive = true;

  get model(): string {
    return config().files.rag.embeddingModel;
  }

  get dims(): number {
    return 1024;
  }

  private async embedBatch(session: Session, texts: string[]): Promise<number[][]> {
    const maxTokens = effectiveMaxTokens();
    const lastToken = !isE5(this.model);
    const inputs = await session.tokenizer(texts, { padding: true, truncation: true, max_length: maxTokens });
    const output = await session.model(inputs);
    return poolToVectors(
      output.last_hidden_state.tolist() as number[][][],
      inputs.attention_mask.tolist() as number[][],
      lastToken,
    );
  }

  private async run(texts: string[]): Promise<number[][]> {
    this.session ??= loadSession(this.cudaActive ? "cuda" : "cpu");
    try {
      const session = await this.session;
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH_SIZE) {
        out.push(...(await this.embedBatch(session, texts.slice(i, i + BATCH_SIZE))));
      }
      return out;
    } catch (error) {
      if (!this.cudaActive) throw error;
      this.cudaActive = false;
      console.warn(`CUDA embedding failed at runtime — falling back to CPU/q8: ${String(error)}`);
      this.session = loadSession("cpu");
      return this.run(texts);
    }
  }

  embedPassages(texts: string[]): Promise<number[][]> {
    return this.run(texts.map((t) => prefixText(t, false)));
  }

  embedQuery(text: string): Promise<number[]> {
    return this.run([prefixText(text, true)]).then((r) => r[0]);
  }
}
