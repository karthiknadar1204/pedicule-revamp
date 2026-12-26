import { z } from "zod/mini";
import { count } from "./receipt-values";

export const dataForSeoTaskId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const keywordTrackLimit = 200;
export const keywordLocations = {
  US: {
    country: "usa",
    location: 2840,
    label: "United States",
    languages: ["en", "es"],
  },
  GB: {
    country: "gbr",
    location: 2826,
    label: "United Kingdom",
    languages: ["en"],
  },
  CA: {
    country: "can",
    location: 2124,
    label: "Canada",
    languages: ["en", "fr"],
  },
  AU: { country: "aus", location: 2036, label: "Australia", languages: ["en"] },
  DE: {
    country: "deu",
    location: 2276,
    label: "Germany",
    languages: ["de", "en"],
  },
  FR: {
    country: "fra",
    location: 2250,
    label: "France",
    languages: ["fr", "en"],
  },
  ES: {
    country: "esp",
    location: 2724,
    label: "Spain",
    languages: ["es", "en"],
  },
  IT: {
    country: "ita",
    location: 2380,
    label: "Italy",
    languages: ["it", "en"],
  },
  NL: {
    country: "nld",
    location: 2528,
    label: "Netherlands",
    languages: ["nl", "en"],
  },
  IL: {
    country: "isr",
    location: 2376,
    label: "Israel",
    languages: ["he", "en"],
  },
  IN: {
    country: "ind",
    location: 2356,
    label: "India",
    languages: ["en", "hi"],
  },
  BR: {
    country: "bra",
    location: 2076,
    label: "Brazil",
    languages: ["pt", "en"],
  },
  PL: {
    country: "pol",
    location: 2616,
    label: "Poland",
    languages: ["pl", "en"],
  },
  SE: {
    country: "swe",
    location: 2752,
    label: "Sweden",
    languages: ["sv", "en"],
  },
};
export type KeywordCountry = keyof typeof keywordLocations;
export const keywordCountry = z.enum(
  Object.keys(keywordLocations) as KeywordCountry[],
);
export function keywordLanguage(
  country: KeywordCountry,
  language: string | null,
) {
  const choices = keywordLocations[country]?.languages;
  if (!choices) return null;
  if (language === null) return choices[0]!;
  return choices.includes(language) ? language : null;
}

export const keywordOperation = z.enum([
  "overview",
  "volume",
  "suggestions",
  "related",
  "difficulty",
  "domain",
  "rank",
  "snapshot",
  "live",
]);
export type KeywordOperation = z.infer<typeof keywordOperation>;
export type RankDepth = 10 | 20 | 30 | 100;
export type KeywordInput = {
  operation: KeywordOperation;
  keywords: string[];
  domain: string;
  country: KeywordCountry;
  language: string;
  depth: RankDepth;
  limit: number;
  scheduled?: boolean;
  maxCostMicros?: number;
  sweep: boolean;
  tag: string;
};
export type KeywordMetric = {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
  cpc: number | null;
  competition: number | null;
  detectedLanguage: string | null;
  otherLanguage: boolean | null;
  intent: string | null;
};
export type DomainStrength = {
  rating: number;
  backlinks: number;
  referringDomains: number;
  referringMainDomains: number;
  spamScore: number | null;
};
export type OrganicResult = {
  position: number;
  domain: string | null;
  url: string | null;
  title: string | null;
  publishedAt: string | null;
};
export type KeywordResponse = {
  id: string | null;
  costMicros: number;
  code: number;
  status: "pending" | "complete" | "failed" | "uncertain";
  failure?:
    | "transient"
    | "credentials"
    | "balance"
    | "invalid"
    | "unavailable"
    | "expired";
  returned?: number;
  effectiveDepth?: RankDepth;
  attempts?: { id: string | null; code: number; depth: RankDepth }[];
  metrics?: KeywordMetric[];
  strength?: DomainStrength;
  results?: OrganicResult[];
  peopleAlsoAsk?: string[];
  relatedSearches?: string[];
  aiOverview?: boolean;
  aiReferences?: { domain: string; url: string | null; title: string | null }[];
  forumBlocks?: number;
};

export function normalizeKeywords(terms: readonly string[]) {
  const clean = terms.map((term) =>
    term.trim().toLowerCase().replace(/\s+/gu, " "),
  );
  return [...new Set(clean)].filter(
    (term) => term && term.length <= 80 && term.split(" ").length <= 10,
  );
}

export function keywordReadiness(
  previouslyAccepted: boolean,
  balance: number | null,
) {
  if (previouslyAccepted) return "ready";
  if (balance == null || !Number.isFinite(balance)) return "unavailable";
  return balance >= 0.01 ? "ready" : "balance";
}

export type KeywordRates = Partial<
  Record<
    Exclude<KeywordOperation, "volume">,
    { requestMicros: number; rowMicros: number }
  >
>;

export function keywordQuoteMicros(input: KeywordInput, rates?: KeywordRates) {
  const { operation, keywords, depth, limit, sweep } = input;
  const rate = rates?.[operation === "volume" ? "overview" : operation];
  if (operation === "domain")
    return rate ? rate.requestMicros + rate.rowMicros : 24_036;
  if (operation === "rank")
    return (rate?.requestMicros ?? 600) * (depth / 10 + 1 + Number(sweep));
  if (operation === "live")
    return (rate?.requestMicros ?? 2_000) * (depth / 10 + 1);
  if (operation === "snapshot") return (rate?.requestMicros ?? 2_000) * 3;
  const rows =
    operation === "suggestions" || operation === "related"
      ? limit
      : normalizeKeywords(keywords).length;
  return rows
    ? (rate?.requestMicros ?? 12_000) + rows * (rate?.rowMicros ?? 120)
    : 0;
}

export function bestRank(results: readonly OrganicResult[], domain: string) {
  const host = (value: string) =>
    value
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
  const target = host(domain);
  let best: OrganicResult | null = null;
  if (!target) return best;
  for (const row of results) {
    if (
      !row.domain ||
      row.position <= 0 ||
      (best && row.position >= best.position)
    )
      continue;
    const candidate = host(row.domain);
    if (candidate === target || candidate.endsWith("." + target)) best = row;
  }
  return best;
}

export function firstPage(position: number | null) {
  return count(position) && position > 0 && position <= 10;
}

export function rankDepthLadder(depth: RankDepth): RankDepth[] {
  const lower: RankDepth[] = [30, 10];
  return [depth, depth, ...lower.filter((n) => n < depth)];
}

type RankState = {
  id: string;
  keyword: string;
  lastPosition: number | null;
  lastCheckedAt: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  lastDeepAt: string | null;
};

export function rankDue(state: RankState, date: Date): 30 | 100 | null {
  const day = 86_400_000;
  const now = date.getTime();
  const recent = (value: string | null, days: number) =>
    value !== null && Date.parse(value) >= now - days * day;
  if (
    state.lastCheckedAt &&
    Date.parse(state.lastCheckedAt) >= Math.floor(now / day) * day
  )
    return null;
  if (date.getUTCDay() === 1) {
    const dormant =
      recent(state.lastCheckedAt, 35) && !recent(state.lastSeenAt, 35);
    const slot = Math.floor(now / (7 * day)) % 4;
    if (dormant && parseInt(state.id.slice(-2), 16) % 4 !== slot) return null;
    return 100;
  }
  if (!recent(state.lastCheckedAt, 8)) return 100;
  return state.lastPosition !== null &&
    state.lastPosition > 0 &&
    state.lastPosition <= 30
    ? 30
    : null;
}

export function domainDifficulty(rating: number | null) {
  const value = rating ?? 0;
  if (value >= 35) return 35;
  if (value >= 20) return 25;
  if (value >= 10) return 15;
  return 10;
}

export function difficultyBand(
  rating: number | null,
  difficulty: number | null,
) {
  if (difficulty == null) return "unknown";
  const ceiling = domainDifficulty(rating);
  if (difficulty < ceiling) return "easy";
  return difficulty < ceiling + 10 ? "stretch" : "hard";
}
