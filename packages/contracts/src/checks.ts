import { z } from "zod/mini";
import { resourceId } from "./workspaces";
import { bounded, item } from "./text";
import { funding } from "./providers";
import { questionKey } from "./questions";

const positive = z.int().check(z.positive());
const count = z.int().check(z.nonnegative());
const date = z.iso.datetime({ offset: true });
const purpose = z.enum(["measurement", "onboarding"]);
export const checkStatus = z.enum([
  "queued",
  "submitting",
  "waiting",
  "analyzing",
  "completed",
  "failed",
  "unresolved",
]);
export const checkInput = z.strictObject({
  quoteId: resourceId,
  setVersion: z.nullable(positive),
  requestKey: resourceId,
});
export const checkSettings = z.object({
  platformReady: z.boolean(),
  customerReady: z.boolean(),
  onboardingReady: z.boolean(),
});
export const checkSummary = z.object({
  id: resourceId,
  purpose,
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
  observedModel: z.string(),
  region: z.nullable(z.string()),
  observedAt: date,
  inputTokens: count,
  cachedTokens: count,
  outputTokens: count,
  searchCalls: count,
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
  competitor: bounded(120),
  evidence: item(1000),
});
export const proposals = z.strictObject({
  company: item(160),
  description: item(1000),
  items: z.array(suggestion).check(
    z.minLength(2),
    z.maxLength(4),
    z.refine(
      (items) =>
        new Set(items.map((i) => questionKey(i.question))).size ===
        items.length,
    ),
  ),
});
export const decision = z.strictObject({
  company: z.boolean(),
  accepted: z.array(z.int().check(z.gte(0), z.lte(3))).check(
    z.maxLength(4),
    z.refine((items) => new Set(items).size === items.length),
  ),
});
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
  proposals: z.nullable(proposals),
  decision: z.nullable(decision),
});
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
