import { readFile } from "node:fs/promises";
import { z } from "zod";
import { parse } from "smol-toml";

const configSchema = z.object({
  app: z.object({ name: z.string(), debug: z.boolean() }),
  auth: z.object({
    accessTokenTtlMinutes: z.number().int().positive(),
    refreshTokenTtlDays: z.number().int().positive(),
    argon2: z.object({
      memoryCostKiB: z.number().int().positive(),
      timeCost: z.number().int().positive(),
      parallelism: z.number().int().positive(),
    }),
  }),
  files: z.object({
    maxFileSizeMb: z.number().positive(),
    storagePath: z.string(),
    rag: z.object({
      chunkTargetTokens: z.number().int().positive(),

      chunkTableMaxTokens: z.number().int().positive(),
      chunkOverlapPercent: z.number().int().nonnegative(),
      topK: z.number().int().positive(),
      embeddingModel: z.string(),

      embeddingDims: z.number().int().positive().default(1024),
      queryInstruction: z.string().default(
        "Given a user question, retrieve relevant passages from a university research proposal document that answer the question",
      ),
      formFastPath: z.boolean().default(true),

      vlmModel: z.string().default(""),
    }),
  }),
  ai: z.object({ mock: z.boolean().default(false), models: z.record(z.string()) }),
  notifications: z.object({}),

  rdm: z
    .object({
      enabled: z.boolean().default(true),
      mock: z.boolean().default(true),
      apiUrl: z.string().url().default("https://api.rdm.nii.ac.jp/v2"),
      filesUrl: z.string().url().default("https://files.rdm.nii.ac.jp/v1"),
      fileName: z.string().min(1).default("dmp.json"),
      pollSeconds: z.number().positive().default(30),
      batchSize: z.number().int().positive().default(5),
      maxAttempts: z.number().int().positive().default(6),
      retryBaseSeconds: z.number().positive().default(60),
      retryMaxSeconds: z.number().positive().default(3600),
      staleMinutes: z.number().positive().default(10),
      requestTimeoutMs: z.number().int().positive().default(20_000),
    })
    .default({}),
});

export type Config = z.infer<typeof configSchema>;

let cached: Config | undefined;

export async function loadConfig(path = "config.toml"): Promise<Config> {
  if (cached) return cached;
  const raw = parse(await readFile(path, "utf8"));
  cached = configSchema.parse(raw);
  return cached;
}

export function config(): Config {
  if (!cached) throw new Error("config not loaded — call loadConfig() at bootstrap");
  return cached;
}
