// unit — การตั้งค่า runtime ของ embedding ต่อ device (ADR-0030): thread และขนาด batch
// session ปลอมแทน model จริง — model จริงทดสอบใน tests/integration/embedding.test.ts
import { availableParallelism } from "node:os";
import { beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "@/shared/config/index.js";
import {
  runtimeFor,
  TransformersEmbedding,
} from "@/shared/adapters/embedding/transformers-embedding.js";

/** จำขนาดของทุก batch ที่ถูกเรียก; vector ของแต่ละข้อความชี้ตำแหน่งตามเลขท้ายข้อความ */
function fakeSession() {
  const batches: number[] = [];
  return {
    batches,
    session: {
      tokenizer: (texts: string[]) =>
        Promise.resolve({
          input_ids: { texts },
          attention_mask: { tolist: () => texts.map(() => [1n]) },
        }),
      model: ({ input_ids }: { input_ids: { texts: string[] } }) => {
        batches.push(input_ids.texts.length);
        const rows = input_ids.texts.map((t) => {
          const hot = Number(/(\d+)$/.exec(t)?.[1]);
          return [Array.from({ length: 32 }, (_, i) => (i === hot ? 1 : 0))];
        });
        return Promise.resolve({ last_hidden_state: { tolist: () => rows } });
      },
    },
  };
}

function adapterOn(device: "cuda" | "cpu", session: unknown): TransformersEmbedding {
  const embedding = new TransformersEmbedding();
  Object.assign(embedding, { cudaActive: device === "cuda", session: Promise.resolve(session) });
  return embedding;
}

const texts = Array.from({ length: 20 }, (_, i) => `passage ${String(i)}`);
const order = (vectors: number[][]) => vectors.map((v) => v.indexOf(1));

describe("embedding runtime per device", () => {
  beforeAll(async () => {
    await loadConfig();
  });

  it("CPU: q8, threads = คอร์ที่ process ใช้ได้จริง ไม่ใช่จำนวน CPU ของ host", () => {
    expect(runtimeFor("cpu").options).toEqual({
      dtype: "q8",
      device: "cpu",
      session_options: { intraOpNumThreads: availableParallelism() },
    });
  });

  it("CUDA: เหมือนเดิม — fp16, ไม่กำหนด thread, batch 8", () => {
    expect(runtimeFor("cuda")).toEqual({
      batchSize: 8,
      options: { dtype: "fp16", device: "cuda" },
    });
  });

  it("CPU: ทีละข้อความ — ครบทุกข้อความ เรียงตามเดิม", async () => {
    const fake = fakeSession();
    const vectors = await adapterOn("cpu", fake.session).embedPassages(texts);
    expect(fake.batches).toEqual(texts.map(() => 1));
    expect(order(vectors)).toEqual(texts.map((_, i) => i));
  });

  it("CUDA: batch ละ 8 — ครบทุกข้อความ เรียงตามเดิม", async () => {
    const fake = fakeSession();
    const vectors = await adapterOn("cuda", fake.session).embedPassages(texts);
    expect(fake.batches).toEqual([8, 8, 4]);
    expect(order(vectors)).toEqual(texts.map((_, i) => i));
  });
});
