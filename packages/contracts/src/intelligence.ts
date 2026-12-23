import { z } from "zod/mini";
import { resourceId } from "./workspaces";
export const analysisUpdate = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("start"),
    grantId: resourceId,
    requestId: resourceId,
    limitMicros: z.int().check(z.gte(100000), z.lte(25000000)),
  }),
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
  available: z.boolean(),
  id: z.nullable(resourceId),
  expiresAt: z.nullable(z.string()),
  status: z.enum([
    "off",
    "queued",
    "profiling",
    "discovery",
    "ready",
    "blocked",
    "stopped",
  ]),
  error: z.nullable(z.string()),
  limitMicros: z.number(),
  limitUnits: z.number(),
  profile: z.nullable(profile),
  calls: z.array(
    z.object({
      id: resourceId,
      stage: z.string(),
      status: z.string(),
      reservedMicros: z.number(),
      spentMicros: z.number(),
      createdAt: z.string(),
    }),
  ),
});
export type AnalysisReport = z.infer<typeof analysisReport>;
export type AnalysisUpdate = z.infer<typeof analysisUpdate>;
