import { z } from "zod";
import { webUrlSchema } from "./web-url.js";
import { contributorSchema } from "./contributor.js";
import { costSchema } from "./cost.js";
import { datasetSchema } from "./dataset.js";
import { MADMP_SCHEMA_VERSION } from "./madmp-vocabularies.js";
import { identifierSchema } from "./identifier.js";

export const dmpSchema = z.object({
  dmp_id: z.string().optional(),
  project_id: z.string().optional(),
  title: z.string().min(1, "ต้องมีชื่อ"),
  description: z.string().min(1, "ต้องมีคำอธิบาย"),
  language: z.string().min(2),
  alternate_identifier: identifierSchema.optional(),

  begin_date: z.coerce.date(),
  end_date: z.coerce.date(),

  ethical_issues_exist: z.boolean(),
  ethical_issues_description: z.string().optional(),
  ethical_issues_report: webUrlSchema.optional(),
  indigenous_considerations: z.string().optional(),

  contributor: z.array(contributorSchema).min(1, "ต้องมีผู้ร่วมอย่างน้อย 1"),
  cost: z.array(costSchema).default([]),

  dataset: z.array(datasetSchema).min(1, "ต้องมีอย่างน้อย 1 dataset"),

  schema_version: z.string().default(MADMP_SCHEMA_VERSION),
});

export type DmpForm = z.infer<typeof dmpSchema>;

export const dmpDraftSchema = dmpSchema.partial();
export type DmpDraft = z.infer<typeof dmpDraftSchema>;

export type DmpDraftInput = z.input<typeof dmpDraftSchema>;
