import { z } from "zod/mini";
import { resourceId } from "./workspaces";
import { bounded, item } from "./text";
import { specificity } from "./library";
import {
  funding,
  observationRoute,
  topicVariation,
  type TopicVariation,
} from "./providers";
import { questionKey } from "./questions";

const positive = z.int().check(z.positive());
const count = z.int().check(z.nonnegative());
const date = z.iso.datetime({ offset: true });
const purpose = z.enum(["measurement", "onboarding"]);
export const outcome = z.enum([
  "answered",
  "no_overview",
  "unsupported",
  "skipped",
  "canceled",
  "refused",
  "failed",
  "pending",
  "unknown_submission",
]);
export type Outcome = z.infer<typeof outcome>;
export const capture = z.object({
  searchRan: z.nullable(z.boolean()),
  queriesCaptured: z.nullable(z.boolean()),
  citationsComplete: z.nullable(z.boolean()),
  observedMarket: z.nullable(z.string()),
  observedLogin: z.nullable(z.enum(["api-key", "signed-in", "signed-out"])),
  domains: z.array(z.string()),
});
export type Capture = z.infer<typeof capture>;
export const checkStatus = z.enum([
  "queued",
  "submitting",
  "waiting",
  "analyzing",
  "completed",
  "failed",
  "unresolved",
  "canceled",
]);
export const checkInput = z.strictObject({
  approvedEligible: z.optional(positive),
  quoteId: resourceId,
  setVersion: z.nullable(positive),
  requestKey: resourceId,
});
export const checkSettings = z.object({
  platformReady: z.boolean(),
  platformTargets: z.array(z.string()),
  customerReady: z.boolean(),
  onboardingReady: z.boolean(),
  scheduleReady: z.boolean(),
  timeZone: z.nullable(z.string()),
});
export const checkSummary = z.object({
  id: resourceId,
  purpose,
  variation: z.optional(topicVariation),
  route: observationRoute,
  outcome,
  comparisonId: resourceId,
  repeat: positive,
  promptId: z.nullable(resourceId),
  status: checkStatus,
  model: z.string(),
  market: z.string(),
  search: z.boolean(),
  createdAt: date,
  finishedAt: z.nullable(date),
  costMicros: z.nullable(count),
  maximumMicros: count,
  question: z.string(),
});
export const searchAction = z.object({
  type: z.string(),
  queries: z.nullable(z.array(z.string())),
  urls: z.array(z.string()),
});
export const citation = z.object({
  url: z.string(),
  title: z.string(),
  start: count,
  end: count,
});
export const answer = z.object({
  id: resourceId,
  text: z.string(),
  observedModel: z.nullable(z.string()),
  region: z.nullable(z.string()),
  observedAt: date,
  inputTokens: z.nullable(count),
  cachedTokens: z.nullable(count),
  outputTokens: z.nullable(count),
  searchCalls: z.nullable(count),
  searches: z.array(searchAction),
  citations: z.array(citation),
  bodyLinks: z.array(z.string()),
  entities: z.array(z.string()),
});
export const suggestion = z.strictObject({
  product: item(120),
  buyer: item(120),
  topic: item(120),
  question: item(1000),
  specificity: z.optional(specificity),
  competitor: bounded(120),
  evidence: item(1000),
});
export const proposals = z
  .strictObject({
    variation: z.optional(topicVariation),
    company: item(160),
    description: item(1000),
    items: z.array(suggestion).check(
      z.minLength(1),
      z.maxLength(20),
      z.refine(
        (items) =>
          new Set(items.map((i) => questionKey(i.question))).size ===
          items.length,
      ),
    ),
  })
  .check(
    z.refine(({ variation, items }) =>
      variation
        ? items.length <= variation.count && items.every((i) => i.specificity)
        : items.length >= 2 && items.length <= 4,
    ),
  );

const topicBrief = z.strictObject({
  company: item(160),
  product: item(120),
  topic: item(120),
  buyer: item(120),
});

export function parseSuggestions(
  variation: TopicVariation | undefined,
  question: string,
  text: string,
) {
  const data: unknown = JSON.parse(text);
  if (!variation) {
    const result = proposals.parse(data);
    if (result.variation) throw new Error("Unexpected topic variation");
    return result;
  }
  const brief = topicBrief.parse(JSON.parse(question));
  const { items } = z
    .strictObject({
      items: z
        .array(z.strictObject({ question: item(400), specificity }))
        .check(z.length(variation.count)),
    })
    .parse(data);
  const unique = new Map(items.map((i) => [questionKey(i.question), i]));
  const { company, ...labels } = brief;
  return proposals.parse({
    company,
    variation,
    description: brief.topic,
    items: Array.from(unique.values(), (draft) => ({
      ...labels,
      ...draft,
      competitor: "",
      evidence: "AI-generated topic variation",
    })),
  });
}

export const decision = z
  .strictObject({
    company: z.boolean(),
    accepted: z.array(z.int().check(z.gte(0), z.lte(19))).check(
      z.maxLength(20),
      z.refine((items) => new Set(items).size === items.length),
    ),
  })
  .check(
    z.refine(
      ({ company, accepted }) => !company || accepted.every((i) => i < 4),
    ),
  );
export const checkDetail = z.object({
  ...checkSummary.shape,
  quoteId: resourceId,
  setVersion: z.nullable(positive),
  observationId: z.nullable(resourceId),
  revision: z.nullable(positive),
  language: z.string(),
  funding,
  instructions: z.string(),
  receiptId: z.nullable(z.string()),
  error: z.nullable(z.string()),
  answer: z.nullable(answer),
  capture: z.nullable(capture),
  proposals: z.nullable(proposals),
  decision: z.nullable(decision),
});
export const checkComparison = z.array(checkDetail);
export const checkList = z.array(checkSummary);
export type CheckInput = z.infer<typeof checkInput>;
export type CheckSettings = z.infer<typeof checkSettings>;
export type CheckStatus = z.infer<typeof checkStatus>;
export type CheckSummary = z.infer<typeof checkSummary>;
export type SearchAction = z.infer<typeof searchAction>;
export type Citation = z.infer<typeof citation>;
export type Answer = z.infer<typeof answer>;
export type Suggestion = z.infer<typeof suggestion>;
export type Proposals = z.infer<typeof proposals>;
export type Decision = z.infer<typeof decision>;
export type CheckDetail = z.infer<typeof checkDetail>;
