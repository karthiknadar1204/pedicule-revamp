import { z } from "zod/mini";
import { sourceDomain } from "./source-report";

export const researchMinimum = { facts: 10, sources: 2 } as const;
const timestamp = z.iso.datetime({ offset: true });
const url = z.httpUrl();
const target = z.object({
  url,
  title: z.string(),
  kind: z.enum(["owned", "search", "citation"]),
  position: z.nullable(z.int()),
});
const source = z.extend(target, {
  finalUrl: z.nullable(url),
  retrievedAt: timestamp,
  error: z.nullable(z.string()),
});
export const researchPage = z.extend(source, {
  text: z.string().check(z.maxLength(16_000)),
  headings: z.optional(z.array(z.string())),
  words: z.optional(z.int()),
  truncated: z.optional(z.boolean()),
});
const fact = z.object({
  url,
  quote: z.string().check(z.minLength(25)),
  claim: z.optional(z.string()),
  support: z.optional(z.int()),
  kind: z.enum([
    "capability",
    "price",
    "step",
    "statistic",
    "guidance",
    "limitation",
    "example",
    "definition",
  ]),
});
const issue = z.object({
  url: z.nullable(url),
  quote: z.nullable(z.string()),
  kind: z.enum(["conflict", "unsupported", "irrelevant"]),
  reason: z.string(),
});
export const contributionTypes = [
  "site_data",
  "decision_rule",
  "worked_example",
  "comparison_table",
  "market_specific",
  "verdict",
] as const;
export const articleStrategy = z.object({
  title: z.string(),
  description: z.string(),
  slug: z.string(),
  format: z.string(),
  intent: z.string(),
  reader: z.string(),
  voice: z.string(),
  contribution: z.string(),
  contributionType: z.optional(z.enum(contributionTypes)),
  contributionSection: z.optional(z.int()),
  evidence: z.array(z.int()),
  targetWords: z.int(),
  passage: z.nullable(z.string()),
  sections: z.array(
    z.object({
      heading: z.string(),
      purpose: z.string(),
      factIds: z.array(z.int()),
    }),
  ),
  faq: z.array(z.string()),
});
const details = z.object({
  language: z.optional(z.string()),
  keyword: z.optional(z.string()),
  sharedTopics: z.optional(z.array(z.string())),
  reusedFacts: z.optional(z.int()),
  search: z.enum(["web", "rankings"]),
  peopleAlsoAsk: z.array(z.string()),
  relatedSearches: z.array(z.string()),
  coverage: z.array(
    z.object({
      url,
      title: z.string(),
      headings: z.array(z.string()),
      words: z.int(),
      rival: z.optional(z.boolean()),
    }),
  ),
  medianWords: z.nullable(z.int()),
  gaps: z.array(z.string()),
  pageText: z.nullable(z.string()),
  plan: z.nullable(articleStrategy),
  reviews: z.array(
    z.object({
      problems: z.array(z.string()),
      reason: z.string(),
      unjudged: z.optional(z.array(z.string())),
      repairs: z.optional(z.array(z.string())),
    }),
  ),
});
export type ArticleStrategy = z.infer<typeof articleStrategy>;
export type ResearchDetails = z.infer<typeof details>;
export const researchSheet = z.object({
  details: z.optional(details),
  interrupted: z.optional(z.literal(true)),
  status: z.enum(["ready", "insufficient"]),
  createdAt: timestamp,
  expiresAt: timestamp,
  sources: z.array(source),
  facts: z.array(fact),
  issues: z.array(issue),
  contribution: z.nullable(z.string()),
  reasons: z.array(z.string()),
});

export type ResearchTarget = z.infer<typeof target>;
export type ResearchSource = z.infer<typeof source>;
export type ResearchPage = z.infer<typeof researchPage>;
export type ResearchSheet = z.infer<typeof researchSheet>;
export type ResearchFact = z.infer<typeof fact>;
export type ResearchIssue = z.infer<typeof issue>;

export function externalEvidence(
  { sources, facts }: Pick<ResearchSheet, "sources" | "facts">,
  domain: string | null,
) {
  const own = domain && sourceDomain(domain);
  const pages = new Map<string, string>();
  for (const page of sources) {
    if (page.error || page.kind === "owned") continue;
    const url = new URL(page.finalUrl ?? page.url);
    const host = sourceDomain(url.hostname);
    if (own && (host === own || host.endsWith("." + own))) continue;
    pages.set(page.url, host + url.pathname.toLowerCase().replace(/\/+$/, ""));
  }
  const quotes = new Set<string>();
  const used = new Set<string>();
  for (const fact of facts) {
    const page = pages.get(fact.url);
    const quote = fact.quote.trim().replace(/\s+/g, " ");
    if (!page || quotes.has(quote)) continue;
    quotes.add(quote);
    used.add(page);
  }
  return {
    facts: quotes.size,
    sources: used.size,
    ready:
      quotes.size >= researchMinimum.facts &&
      used.size >= researchMinimum.sources,
  };
}

export function mentionsPrice(text: string) {
  return /[$€£₹¥]\s*\d|\d\s*(?:USD|GBP|EUR|INR)\b|\bfree (?:trial|plan|tier)\b/i.test(
    text,
  );
}

export function researchExpiry(page: ResearchPage) {
  const pricing =
    /\b(pricing|prices?|subscriptions?|per month|per year)\b|\/plans?\b/i;
  const features =
    /\b(features?|plans?|changelog|releases?|supports?|availability)\b/i;
  const content = [page.finalUrl ?? page.url, page.title, page.text].join(" ");
  const days =
    page.error || mentionsPrice(content) || pricing.test(content)
      ? 1
      : page.kind === "owned" || features.test(content)
        ? 7
        : 45;
  return new Date(Date.parse(page.retrievedAt) + days * 86_400_000);
}
