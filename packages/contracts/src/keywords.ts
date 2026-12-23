import { z } from "zod/mini";

export const keywordCountry = z.enum(["US", "GB", "IN", "CA", "AU"]);
export type KeywordCountry = z.infer<typeof keywordCountry>;
export const keywordRequest = z.strictObject({
  country: keywordCountry,
  quote: z.string().check(z.length(64)),
});
export type KeywordRequest = z.infer<typeof keywordRequest>;

const metric = z.object({
  keyword: z.string(),
  volume: z.nullable(z.number()),
  difficulty: z.nullable(z.number()),
  intent: z.nullable(z.string()),
});
export type KeywordMetric = z.infer<typeof metric>;
const strength = z.object({
  rating: z.nullable(z.number()),
  backlinks: z.nullable(z.number()),
  referringDomains: z.nullable(z.number()),
});
export type DomainStrength = z.infer<typeof strength>;
const organic = z.object({
  position: z.number(),
  url: z.string(),
  title: z.string(),
  domain: z.string(),
});
export type OrganicResult = z.infer<typeof organic>;
const operation = z.enum(["ideas", "related", "overview", "domain", "rank"]);
export type KeywordOperation = z.infer<typeof operation>;
export type KeywordResponse = {
  id: string | null;
  costMicros: number;
  code: number;
  status: "pending" | "complete" | "failed";
  metrics?: KeywordMetric[];
  strength?: DomainStrength;
  results?: OrganicResult[];
};
export const keywordResearch = z.object({
  country: keywordCountry,
  domain: z.nullable(z.string()),
  competitors: z.array(z.string()),
  seeds: z.array(
    z.object({ keyword: z.string(), source: z.string(), track: z.boolean() }),
  ),
  quote: z.string(),
  estimateMicros: z.number(),
  tasks: z.number(),
  cached: z.number(),
  blocked: z.nullable(
    z.enum([
      "permission",
      "connection",
      "budget",
      "website",
      "seeds",
      "uncertain",
    ]),
  ),
  run: z.nullable(
    z.object({
      id: z.string(),
      createdAt: z.string(),
      status: z.enum(["queued", "running", "complete", "partial", "uncertain"]),
      spentMicros: z.number(),
      reservedMicros: z.number(),
      receipts: z.array(
        z.object({
          operation,
          keyword: z.nullable(z.string()),
          id: z.nullable(z.string()),
          code: z.number(),
          costMicros: z.number(),
          status: z.enum(["pending", "complete", "failed"]),
        }),
      ),
    }),
  ),
  strength: z.nullable(strength),
  keywords: z.array(
    z.object({
      ...metric.shape,
      source: z.string(),
      checkedAt: z.nullable(z.string()),
      position: z.nullable(z.number()),
      results: z.array(organic),
      history: z.array(
        z.object({ date: z.string(), position: z.nullable(z.number()) }),
      ),
    }),
  ),
});
export type KeywordResearch = z.infer<typeof keywordResearch>;
