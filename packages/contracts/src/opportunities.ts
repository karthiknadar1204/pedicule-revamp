import { z } from "zod/mini";
import { keywordCountry } from "./keywords";

const texts = z.array(z.string());
const question = z.object({
  id: z.string(),
  text: z.string(),
  topic: z.string(),
  intent: z.string(),
  targetUrl: z.nullable(z.string()),
  answers: z.number(),
  misses: z.number(),
  targets: z.number(),
  recommended: texts,
  lostCitations: z.number(),
  comparisons: texts,
  observationIds: texts,
  markets: texts,
});
export type OpportunityQuestion = z.infer<typeof question>;

const action = z.enum([
  "create",
  "improve",
  "consolidate",
  "refresh",
  "link",
  "tool",
  "external",
  "gap",
  "defer",
]);
export type OpportunityAction = z.infer<typeof action>;
const metric = z.nullable(z.number());
export const opportunity = z.object({
  id: z.string(),
  title: z.string(),
  action,
  reason: z.string(),
  nextStep: z.string(),
  questions: z.array(question),
  keywords: z.array(
    z.object({
      keyword: z.string(),
      volume: metric,
      difficulty: metric,
      intent: z.nullable(z.string()),
      position: metric,
      checkedAt: z.nullable(z.string()),
    }),
  ),
  pages: z.array(
    z.object({ title: z.string(), url: z.string(), evidence: z.string() }),
  ),
  sources: z.array(
    z.object({ title: z.string(), url: z.string(), position: metric }),
  ),
  search: z.array(
    z.object({
      query: z.string(),
      page: z.string(),
      impressions: z.number(),
      days: z.optional(z.number()),
      complete: z.optional(z.boolean()),
      clicks: z.number(),
      position: metric,
    }),
  ),
  score: z.number(),
  factors: z.array(
    z.object({ label: z.string(), points: z.number(), reason: z.string() }),
  ),
});
export type Opportunity = z.infer<typeof opportunity>;
export const opportunityReport = z.object({
  country: keywordCountry,
  domain: z.nullable(z.string()),
  rating: metric,
  crawledAt: z.nullable(z.string()),
  pages: z.number(),
  researchedAt: z.nullable(z.string()),
  searchThrough: z.nullable(z.string()),
  questionCount: z.number(),
  keywordCount: z.number(),
  topics: z.array(opportunity),
});
export type OpportunityReport = z.infer<typeof opportunityReport>;
