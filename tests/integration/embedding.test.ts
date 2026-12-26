// integration — embed ผ่าน OpenRouter embeddings API: batch → vector dims ถูก, normalize แล้ว
// ใช้ model จาก config.toml; opt-out ด้วย SKIP_EMBEDDING=1 เมื่อไม่มี AI_API_KEY/net
import { describe, expect, it, beforeAll } from "vitest";
import { loadConfig } from "@/shared/config/index.js";
import { OpenRouterEmbedding } from "@/shared/adapters/embedding/open-router-embedding.js";

const skip = process.env.SKIP_EMBEDDING === "1" || process.env.AI_API_KEY === undefined;

describe.skipIf(skip)("embedding adapter (integration)", () => {
  beforeAll(async () => {
    await loadConfig();
  });

  it("embed batch → dims ตาม config, L2-normalized, ข้อความใกล้กัน similarity สูงกว่า", async () => {
    const embedding = new OpenRouterEmbedding();
    const passages = [
      "Sampling protocol for pollinator populations across three districts.",
      "Data storage plan uses encrypted university servers.",
    ];
    const vectors = await embedding.embedPassages(passages);
    expect(vectors).toHaveLength(2);
    for (const v of vectors) {
      expect(v).toHaveLength(embedding.dims);
      const norm = Math.sqrt(v.reduce((s: number, x: number) => s + x * x, 0));
      expect(norm).toBeCloseTo(1, 3);
    }

    const query = await embedding.embedQuery("how do we sample bees in the field?");
    const score = (v: number[]) => v.reduce((s, x, i) => s + x * query[i], 0);
    expect(score(vectors[0])).toBeGreaterThan(score(vectors[1]));
  }, 60_000);
});
