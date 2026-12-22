import { z } from "zod/mini";
import { rival, rivalInput } from "./library";
import { mention } from "./mentions";
import { reportRecord } from "./reports";
import { bounded, item } from "./text";
import { resourceId } from "./workspaces";

export const competitorMode = z.enum(["original", "current"]);
const name = item(120);
const domains = rivalInput.shape.domains;
const id = resourceId;
const date = z.iso.date().check(z.refine((d) => !d.startsWith("0000")));
const count = z.int().check(z.nonnegative());
const attribution = {
  actorName: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
};
const keys = { answerId: id, promptId: id, observationId: id };
export const candidateAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("accept"), id, domains }),
  z.strictObject({ action: z.literal("merge"), id, rivalId: id }),
  z.strictObject({ action: z.literal("exclude"), id }),
  z.strictObject({ action: z.literal("undo"), id }),
  z.strictObject({ action: z.literal("add"), name, answerId: id, domains }),
  z.strictObject({
    action: z.literal("removeAlias"),
    rivalId: id,
    alias: name,
  }),
]);
const candidate = z.object({
  id,
  name,
  domain: z.nullable(z.string()),
  excerpt: z.string(),
  ...keys,
  count,
  state: z.enum(["pending", "accepted", "merged", "excluded"]),
  rivalId: z.nullable(id),
  history: z.array(z.object({ action: z.string(), ...attribution })),
});
const attributes = {
  company: item(160),
  plan: bounded(120),
  attribute: item(160),
  value: item(500),
};
const identity = { ...attributes, productId: id, market: item(120) };
export const claimInput = z.strictObject({
  ...attributes,
  answerId: id,
  excerpt: item(1500),
});
const review = { action: z.enum(["dispute", "resolve"]), reason: item(1000) };
export const claimReviewInput = z.strictObject({ claimId: id, ...review });
const fact = {
  ...identity,
  source: item(2048).check(
    z.refine((url) => {
      const target = URL.parse(url);
      return (
        !!target &&
        ["http:", "https:"].includes(target.protocol) &&
        !target.username &&
        !target.password
      );
    }),
  ),
  independent: z.boolean(),
  validFrom: date,
  validTo: z.nullable(date),
  insteadOf: z.nullable(id),
};
export const factInput = z
  .strictObject(fact)
  .check(z.refine((f) => !f.validTo || f.validTo >= f.validFrom));
export const approvedFact = z.object({ ...fact, id, ...attribution });
const evidence = z.object({
  answerId: id,
  excerpt: z.string(),
  start: count,
  end: count,
  day: date,
  status: z.enum(["supported", "contradicted", "stale", "unverified"]),
});
const claim = z.object({
  id,
  ...identity,
  evidence: z.array(evidence),
  reviews: z.array(z.object({ ...review, ...attribution })),
});
const result = z.object({
  name: z.string(),
  mentioned: z.boolean(),
  cited: z.boolean(),
  hasDomains: z.boolean(),
  rank: z.nullable(count),
  excerpt: z.nullable(z.string()),
  url: z.nullable(z.string()),
});
const response = z.object({
  ...keys,
  question: z.string(),
  day: date,
  market: z.string(),
  productId: id,
  assistant: z.string(),
  search: z.boolean(),
  channel: reportRecord.shape.channel,
  period: z.enum(["current", "previous"]),
  customer: z.boolean(),
  brand: z.string(),
  assessments: reportRecord.shape.assessments,
  citations: z.boolean(),
  mentions: z.array(mention),
  results: z.array(result),
});
export const competitorReport = z.object({
  mode: competitorMode,
  company: z.string(),
  products: z.array(z.object({ id, name: z.string() })),
  rivals: z.array(rival),
  candidates: z.array(candidate),
  answers: z.array(response),
  claims: z.array(claim),
  facts: z.array(approvedFact),
});
export type CompetitorReport = z.infer<typeof competitorReport>;
export type CompetitorMode = z.infer<typeof competitorMode>;
export type CompetitorAnswer = z.infer<typeof response>;
export type CompetitorCandidate = z.infer<typeof candidate>;
export type CandidateAction = z.infer<typeof candidateAction>;
export type ClaimInput = z.infer<typeof claimInput>;
export type ClaimReviewInput = z.infer<typeof claimReviewInput>;
export type Claim = z.infer<typeof claim>;
export type ApprovedFact = z.infer<typeof approvedFact>;
export type FactInput = z.infer<typeof factInput>;
