import { z } from "zod";
import { webUrlSchema } from "./web-url.js";
import { DataAccess, DatasetStatus, DomainKeyEnum, YesNoUnknown } from "./enums.js";
import { distributionSchema } from "./distribution.js";
import { validateDomainMetadata } from "@shared/domain-profiles/domain-profiles.js";

export const schemaFieldSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  description: z.string().optional(),
});

export const preservationSchema = z.object({
  repository: z.string().optional(),
  duration: z.string().optional(),
  format: z.string().optional(),
  doi_requested: z.boolean().default(false),
  statement: z.string().optional(),
});

const datasetBase = z.object({
  dataset_id: z.string().optional(),
  title: z.string().min(1),
  description: z.string().optional(),
  status: DatasetStatus.default("planned"),
  located_at: z.string().optional(),
  access: DataAccess,
  personal_data: YesNoUnknown,
  sensitive_data: YesNoUnknown,
  personal_data_plan: z.string().optional(),
  protection_level: z.string().min(1),

  protection_level_other_nomenclature: z.string().optional(),
  protection_level_other: z.string().optional(),
  security_classification_level: z.string().min(1),
  security_classification_level_other_nomenclature: z.string().optional(),
  security_classification_level_other: z.string().optional(),
  data_quality_assurance: z.string().optional(),
  keyword: z.array(z.string()).default([]),

  domain: DomainKeyEnum.default("generic"),
  domain_metadata: z.record(z.unknown()).default({}),
  language: z.string().optional(),
  preservation: preservationSchema.default({ doi_requested: false }),
  distribution: z.array(distributionSchema).default([]),
});

export const datasetSchema = z.discriminatedUnion("type", [
  datasetBase.extend({
    type: z.literal("raw"),
    schema_fields: z.array(schemaFieldSchema).default([]),
  }),
  datasetBase.extend({
    type: z.literal("software"),
    repository_url: webUrlSchema.optional(),
    software_version: z.string().optional(),
  }),
  datasetBase.extend({ type: z.literal("publication") }),
  datasetBase.extend({ type: z.literal("other") }),
]).superRefine((dataset, ctx) => {
  const result = validateDomainMetadata(dataset.domain, dataset.domain_metadata);
  if (result.success) return;

  result.error.issues.forEach((issue) => {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["domain_metadata", ...issue.path],
      message: issue.message,
    });
  });
});

export type Dataset = z.infer<typeof datasetSchema>;
