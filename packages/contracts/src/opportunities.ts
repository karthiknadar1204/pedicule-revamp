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
const probability = z.number().check(z.minimum(0), z.maximum(1));
const assessment = z.object({
  fit: probability,
  evergreen: probability,
  pitch: probability,
  intent: z.string(),
  coverageGap: z.string(),
  pillar: z.string(),
  audience: z.string(),
  outline: texts,
  competitor: z.nullable(z.string()),
});
const choice = z.object({
  ...assessment.shape,
  id: z.string(),
  evidence: z.string(),
  qualification: z.optional(z.string()),
  action,
  reason: z.string(),
  nextStep: z.string(),
  url: z.nullable(z.string()),
  quote: z.nullable(z.string()),
});
export const discovery = z.object({
  country: keywordCountry,
  language: z.string(),
  assessedAt: z.iso.datetime({ offset: true }),
  siteHash: z.optional(z.string()),
  choices: z.array(choice),
  batches: z.optional(z.number()),
  widerBatches: z.optional(z.number()),
  refused: z.optional(texts),
  judgeError: z.optional(z.string()),
  seeds: texts,
  seedGroups: z.optional(z.record(z.string(), z.string())),
});
export type Discovery = z.infer<typeof discovery>;
export type TopicDecision = Discovery["choices"][number];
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
      cluster: z.optional(z.string()),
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
      queryDays: z.optional(z.number()),
      complete: z.optional(z.boolean()),
      clicks: z.number(),
      position: metric,
    }),
  ),
  score: z.number(),
  assessment: z.optional(assessment),
  peopleAlsoAsk: z.optional(texts),
  relatedSearches: z.optional(texts),
  factors: z.array(
    z.object({ label: z.string(), points: z.number(), reason: z.string() }),
  ),
});
export type Opportunity = z.infer<typeof opportunity>;
export const opportunityReport = z.object({
  thresholds: z.optional(
    z.object({ minVolume: z.number(), maxDifficulty: z.number() }),
  ),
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

export function discoveryEvidence(topic: Opportunity) {
  return JSON.stringify([
    topic.title,
    topic.questions.map((q) => [
      q.id,
      q.text,
      q.targetUrl,
      q.answers,
      q.misses,
      q.lostCitations,
      q.recommended,
      q.comparisons,
    ]),
    topic.keywords.map((k) => [
      k.keyword,
      k.volume,
      k.difficulty,
      k.intent,
      k.position,
      k.checkedAt,
    ]),
    topic.pages.map((p) => [p.url, p.evidence]),
    topic.search.map((s) => [
      s.query,
      s.page,
      s.days,
      s.complete,
      s.position,
      s.clicks,
      s.impressions,
      ...(s.queryDays === undefined ? [] : [s.queryDays]),
    ]),
    topic.sources.map((s) => [s.title, s.url, s.position]),
    ...(topic.peopleAlsoAsk?.length || topic.relatedSearches?.length
      ? [topic.peopleAlsoAsk ?? [], topic.relatedSearches ?? []]
      : []),
  ]);
}
