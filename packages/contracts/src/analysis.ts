import { z } from "zod/mini";
import { mention, mentionReview } from "./mentions";
import { sourceEvidence } from "./sources";
import { resourceId } from "./workspaces";

export const assessmentMicros = 2919;
import { defaultUtilityModel } from "./model-routing";
export const assessmentModel = defaultUtilityModel.model;
const revision = z.int().check(z.positive());
export const judgment = z.object({
  name: z.string(),
  tone: z.enum(["positive", "negative", "neutral", "mixed", "unknown"]),
  recommended: z.nullable(z.boolean()),
  excerpt: z.nullable(z.string()),
  model: z.string(),
});
export const analysisVersion = z.object({
  ...sourceEvidence.shape,
  revision,
  createdAt: z.iso.datetime({ offset: true }),
  rule: z.string(),
  mentions: z.array(mention),
  judgments: z.array(judgment),
  assessment: z.enum(["none", "pending", "completed", "unknown", "denied"]),
  costMicros: z.nullable(z.int().check(z.nonnegative())),
  error: z.nullable(z.string()),
});
export const assessmentQuote = z.object({
  model: z.string(),
  unitMicros: z.int(),
  proof: z.string(),
});
export const analysisHistory = z.object({
  quote: z.optional(assessmentQuote),
  versions: z.array(analysisVersion),
  pending: z.boolean(),
  canAssess: z.boolean(),
});
export const reanalysisInput = z
  .strictObject({
    requestKey: resourceId,
    scope: z.enum(["answer", "comparison"]),
    review: z.optional(mentionReview),
  })
  .check(z.refine(({ scope, review }) => !review || scope === "answer"));
export const assessmentInput = z.strictObject({
  proof: z.optional(z.string()),
  requestKey: resourceId,
  revision,
});
export type Judgment = z.infer<typeof judgment>;
export type AnalysisVersion = z.infer<typeof analysisVersion>;
export type AnalysisHistory = z.infer<typeof analysisHistory>;
export type ReanalysisInput = z.infer<typeof reanalysisInput>;
export type AssessmentInput = z.infer<typeof assessmentInput>;
