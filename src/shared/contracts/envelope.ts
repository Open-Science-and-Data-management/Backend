import { z } from "zod";
import { aiUsageReportSchema } from "./ai.js";

export const errorDetailSchema = z.object({
  type: z.string(),
  code: z.string(),
  message: z.string(),
  param: z.string().optional(),
});
export type ErrorDetail = z.infer<typeof errorDetailSchema>;

export const errorEnvelopeSchema = z.object({
  error: errorDetailSchema,
});
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

export type ListEnvelope<T = unknown> = {
  object: "list";
  data: T[];
  has_more: boolean;
  total_count: number;
};

export function listOf<T>(data: T[], hasMore: boolean, totalCount: number): ListEnvelope<T> {
  return { object: "list", data, has_more: hasMore, total_count: totalCount };
}

export const aiSseEventSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("status"), message: z.string() }),
  z.object({
    event: z.literal("tool"),
    name: z.string(),
    detail: z.string().optional(),
  }),
  z.object({ event: z.literal("delta"), text: z.string() }),
  z.object({ event: z.literal("proposal"), proposal: z.unknown() }),
  z.object({
    event: z.literal("done"),
    entry_id: z.string().optional(),
    dmp_id: z.string().optional(),
    project_id: z.string().uuid().optional(),
    usage: aiUsageReportSchema.optional(),
    sources: z
      .array(z.object({ file_id: z.string().uuid(), filename: z.string(), heading_path: z.string().nullable(), score: z.number() }))
      .optional(),
  }),
  z.object({
    event: z.literal("error"),
    code: z.string(),
    message: z.string(),
    usage: aiUsageReportSchema.optional(),
    resets_at: z.string().optional(),
  }),
]);
export type AiSseEvent = z.infer<typeof aiSseEventSchema>;
