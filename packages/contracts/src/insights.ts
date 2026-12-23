import { z } from "zod/mini";
import { resourceId } from "./workspaces";

const count = z.int().check(z.nonnegative());
const day = z.iso.date();
const period = { from: day, to: day };
const level = z.enum(["action", "review", "watch", "warning"]);
const url = z.string().check(
  z.refine((value) => {
    const parsed = URL.parse(value);
    return (
      !!parsed &&
      ["https:", "http:"].includes(parsed.protocol) &&
      !parsed.username &&
      !parsed.password
    );
  }),
);
const weight = z.int().check(z.gte(1), z.lte(3));

export const insightEvidence = z.object({
  kind: z.enum([
    "question",
    "answer",
    "keyword",
    "page",
    "search",
    "analytics",
    "traffic",
    "claim",
  ]),
  label: z.string(),
  date: day,
  url: z.optional(url),
  answerId: z.optional(resourceId),
  promptId: z.optional(resourceId),
  observationId: z.optional(resourceId),
  revision: z.optional(count),
  analysisRevision: z.optional(count),
  versionId: z.optional(resourceId),
  snapshotId: z.optional(resourceId),
  market: z.optional(z.string()),
});
export type InsightEvidence = z.infer<typeof insightEvidence>;

export const finding = z.object({
  rule: z.enum([
    "seo_content",
    "repeated_omission",
    "rival_advantage",
    "lost_citation",
    "external_article",
    "broken_destination",
    "inaccurate_claim",
    "falling_traffic",
    "weak_journey",
    "data_quality",
  ]),
  version: z.int().check(z.positive()),
  ...period,
  numerator: count,
  denominator: count,
  level,
  title: z.string(),
  reason: z.string(),
  verification: z.string(),
  missing: z.array(z.string()),
  productId: z.nullable(resourceId),
  need: z.string(),
  action: z.string(),
  destination: z.nullable(url),
  evidence: z.array(insightEvidence),
  severity: weight,
  businessValue: weight,
});
export type Finding = z.infer<typeof finding>;

export const proposal = z.object({
  id: resourceId,
  key: z.string(),
  status: z.enum(["open", "dismissed", "duplicate", "reopened", "accepted"]),
  revision: count,
  duplicateOf: z.nullable(resourceId),
  level,
  title: z.string(),
  destination: z.nullable(url),
  priority: count,
  reasons: z.array(z.string()),
  findings: z.array(finding),
});
export type Proposal = z.infer<typeof proposal>;
export type DetectedProposal = Omit<
  Proposal,
  "id" | "status" | "revision" | "duplicateOf"
>;

export const insightReport = z.object({
  analyzedAt: z.nullable(z.iso.datetime({ offset: true })),
  state: z.enum(["ready", "pending", "failed", "empty"]),
  ...period,
  timeZone: z.string(),
  answers: count,
  questions: count,
  proposals: z.array(proposal),
});
export type InsightReport = z.infer<typeof insightReport>;
export type DetectionResult = Pick<
  InsightReport,
  "from" | "to" | "timeZone" | "answers" | "questions"
> & { proposals: DetectedProposal[] };

export const insightReview = z
  .strictObject({
    action: z.enum(["dismiss", "reopen", "duplicate"]),
    revision: z.int().check(z.positive()),
    duplicateOf: z.optional(resourceId),
  })
  .check(
    z.refine((input) => (input.action === "duplicate") === !!input.duplicateOf),
  );
export type InsightReview = z.infer<typeof insightReview>;
