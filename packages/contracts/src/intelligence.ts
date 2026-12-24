import { z } from "zod/mini";
import { resourceId } from "./workspaces";
const mode = z.enum(["once", "continuous"]);
const version = z.int().check(z.positive());
const researchRequest = z.strictObject({
  articlesPerWeek: z.optional(z.int().check(z.gte(1), z.lte(7))),
  savedOnly: z.optional(z.literal(true)),
  mode,
  connectionId: resourceId,
  version,
});
const time = z.nullable(z.iso.datetime({ offset: true }));
const count = z.int().check(z.nonnegative());
export const researchCycle = z.object({
  savedOnly: z.optional(z.literal(true)),
  mode,
  phase: z.enum([
    "discovery",
    "measuring",
    "evaluating",
    "evidence",
    "waiting",
    "complete",
    "blocked",
  ]),
  round: count,
  market: z.string(),
  nextAt: time,
  assessedAt: time,
  measured: count,
  pendingRankings: z.optional(count),
  backlogCount: z.optional(count),
  qualifiedKeywords: z.optional(z.array(z.string())),
  purchaseStage: z.optional(
    z.enum(["overview", "difficulty", "suggestions", "wider", "rank"]),
  ),
  planStatus: z.optional(
    z.enum(["researching", "ready", "insufficient", "empty"]),
  ),
  planTitle: z.optional(z.string()),
  attempts: z.optional(
    z.array(
      z.object({
        briefId: resourceId,
        title: z.string(),
        pending: z.boolean(),
        facts: count,
        sources: count,
        reason: z.nullable(z.string()),
      }),
    ),
  ),
  planReason: z.optional(z.string()),
  plannedFacts: z.optional(count),
  plannedSources: z.optional(count),
  reserveAdded: z.optional(count),
  reviewedTopics: z.optional(count),
  qualified: count,
  exhausted: count,
  added: count,
  spentMicros: count,
  minVolume: count,
  maxDifficulty: count,
  error: z.nullable(z.string()),
});
export type ResearchCycle = z.infer<typeof researchCycle>;
export const analysisUpdate = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("start"),
    research: z.optional(researchRequest),
    grantId: resourceId,
    requestId: resourceId,
  }),
  z.strictObject({ op: z.literal("resume"), grantId: resourceId }),
  z.strictObject({ op: z.literal("stop"), requestId: resourceId }),
]);
const profile = z.object({
  positioning: z.string(),
  audiences: z.array(z.string()),
  products: z.array(z.string()),
  language: z.string(),
  voice: z.string(),
  topics: z.array(z.string()),
  facts: z.array(
    z.object({
      value: z.string(),
      kind: z.string(),
      source: z.httpUrl(),
      quote: z.string(),
    }),
  ),
});
export const analysisReport = z.object({
  active: z.boolean(),
  articlesPerWeek: z.optional(count),
  pausedReason: z.optional(z.string()),
  backlogCount: z.optional(count),
  keywordConnection: z.nullable(
    z.object({ id: resourceId, version, masked: z.string() }),
  ),
  research: z.nullable(researchCycle),
  available: z.boolean(),
  models: z.array(z.string()),
  id: z.nullable(resourceId),
  expiresAt: z.nullable(z.string()),
  status: z.enum([
    "off",
    "queued",
    "profiling",
    "discovery",
    "ready",
    "stale",
    "blocked",
    "stopped",
  ]),
  error: z.nullable(z.string()),
  profile: z.nullable(profile),
  calls: z.array(
    z.object({
      id: resourceId,
      stage: z.string(),
      model: z.nullable(z.string()),
      supplier: z.nullable(z.string()),
      status: z.string(),
      reservedMicros: z.number(),
      spentMicros: z.number(),
      createdAt: z.string(),
    }),
  ),
});
export type AnalysisReport = z.infer<typeof analysisReport>;
export type AnalysisUpdate = z.infer<typeof analysisUpdate>;
