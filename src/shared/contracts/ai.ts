import { z } from "zod";

export const aiErrorCodeSchema = z.enum([
  "ai_auth_failed",
  "ai_payment_required",
  "ai_rate_limited",
  "ai_invalid_request",
  "ai_provider_error",
  "ai_network_error",
  "ai_stream_error",
  "ai_content_filtered",
  "ai_aborted",
]);
export type AiErrorCode = z.infer<typeof aiErrorCodeSchema>;

export const aiErrorDetailSchema = z.object({
  code: aiErrorCodeSchema,
  message: z.string(),
  retryable: z.boolean(),
});
export type AiErrorDetail = z.infer<typeof aiErrorDetailSchema>;

export const aiUsageReportSchema = z.object({
  input_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
  cached_input_tokens: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
});
export type AiUsageReport = z.infer<typeof aiUsageReportSchema>;

export const aiQuotaSchema = z.object({
  object: z.literal("ai_quota"),
  limit: z.number().int().nonnegative(),
  used: z.number().int().nonnegative(),
  remaining: z.number().int(),
  resets_at: z.string().nullable(),
});
export type AiQuota = z.infer<typeof aiQuotaSchema>;

export const aiThreadEntryKindSchema = z.enum(["user", "event", "assistant"]);
export const aiThreadEntrySchema = z.object({
  object: z.literal("ai_thread_entry"),
  entry_id: z.string().uuid(),
  dmp_id: z.string().uuid().nullable(),
  project_id: z.string().uuid().nullable(),
  kind: aiThreadEntryKindSchema,
  content: z.unknown(),
  token_count: z.number().int().nonnegative(),
  decision: z.enum(["accepted", "rejected", "stale"]).nullable(),
  hidden: z.boolean(),
  created_at: z.string(),
});
export type AiThreadEntry = z.infer<typeof aiThreadEntrySchema>;

export const threadDecisionSchema = z.enum(["accepted", "rejected", "stale"]);

export const chatInputSchema = z.object({
  message: z.string().min(1),
  section: z.string().optional(),
});

export const analyzeProposalInputSchema = z.object({
  project_id: z.string().uuid(),
  file_id: z.string().uuid(),
  dmp_id: z.string().uuid().optional(),
  direction: z.string().optional(),
});

export const genericActionInputSchema = z.object({
  direction: z.string().optional(),
}).passthrough();

export const projectChatInputSchema = z.object({
  message: z.string().min(1),
  file_ids: z.array(z.string().uuid()).optional(),
});
export type ProjectChatInput = z.infer<typeof projectChatInputSchema>;

export const ragSourceSchema = z.object({
  file_id: z.string().uuid(),
  filename: z.string(),
  heading_path: z.string().nullable(),
  score: z.number(),
});
export type RagSource = z.infer<typeof ragSourceSchema>;
