import { z } from "zod";

export const ORCID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;

export const contributorSchema = z.object({
  contributor_id: z.string().optional(),
  title: z.string().optional(),
  name: z.string().min(1),
  surname: z.string().optional(),
  role: z.string().min(1),
  email: z.string().email("รูปแบบอีเมลไม่ถูกต้อง").or(z.literal("")).optional(),
  orcid: z
    .string()
    .regex(ORCID, "รูปแบบ ORCID ไม่ถูกต้อง")
    .or(z.literal(""))
    .optional(),
  is_contact: z.boolean().default(false),

  user_id: z.string().optional(),
});
export type Contributor = z.infer<typeof contributorSchema>;
