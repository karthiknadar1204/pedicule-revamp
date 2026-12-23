import { z } from "zod/mini";

export const keywordLocations = {
  US: { country: "usa", location: 2840, languages: ["en", "es"] },
  GB: { country: "gbr", location: 2826, languages: ["en"] },
  IN: { country: "ind", location: 2356, languages: ["en", "hi"] },
  CA: { country: "can", location: 2124, languages: ["en", "fr"] },
  AU: { country: "aus", location: 2036, languages: ["en"] },
  DE: { country: "deu", location: 2276, languages: ["de", "en"] },
  FR: { country: "fra", location: 2250, languages: ["fr", "en"] },
  ES: { country: "esp", location: 2724, languages: ["es", "en"] },
  IT: { country: "ita", location: 2380, languages: ["it", "en"] },
  NL: { country: "nld", location: 2528, languages: ["nl", "en"] },
  IL: { country: "isr", location: 2376, languages: ["he", "en"] },
  BR: { country: "bra", location: 2076, languages: ["pt", "en"] },
  PL: { country: "pol", location: 2616, languages: ["pl", "en"] },
  SE: { country: "swe", location: 2752, languages: ["sv", "en"] },
};
export const keywordCountry = z.enum(
  Object.keys(keywordLocations) as (keyof typeof keywordLocations)[],
);
export function keywordLanguage(
  country: KeywordCountry,
  language: string | null,
) {
  const codes = keywordLocations[country].languages;
  const code = language?.split("-")[0]?.toLowerCase();
  return code && codes.includes(code) ? code : codes[0]!;
}
export type RankDepth = 10 | 30 | 100;
export const keywordFilter = z.optional(keywordCountry);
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
  publishedAt: z.optional(z.string()),
});
export type OrganicResult = z.infer<typeof organic>;
const operation = z.enum(["ideas", "related", "overview", "domain", "rank"]);
export type KeywordOperation = z.infer<typeof operation>;
const features = {
  peopleAlsoAsk: z.optional(z.array(z.string())),
  relatedSearches: z.optional(z.array(z.string())),
  aiOverview: z.optional(z.boolean()),
  forumBlocks: z.optional(z.number()),
};
export type KeywordResponse = {
  peopleAlsoAsk?: string[];
  relatedSearches?: string[];
  aiOverview?: boolean;
  forumBlocks?: number;
  id: string | null;
  costMicros: number;
  code: number;
  status: "pending" | "complete" | "failed";
  metrics?: KeywordMetric[];
  strength?: DomainStrength;
  results?: OrganicResult[];
};
export const keywordResearch = z.object({
  language: z.string(),
  rankDepth: z.nullable(z.number()),
  confirmation: z.boolean(),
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
      ...features,
      depth: z.optional(z.number()),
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
