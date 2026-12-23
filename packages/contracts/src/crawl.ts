import { z } from "zod/mini";
import { normalizeWebsite } from "./sites";
import { item, bounded } from "./text";

const url = item(2048).check(z.refine((s) => normalizeWebsite(s)?.href === s));
const count = z.int().check(z.nonnegative());
const fact = z.strictObject({
  kind: z.enum([
    "brand",
    "product",
    "positioning",
    "audience",
    "feature",
    "pricing",
    "language",
    "style",
    "claim",
    "cta",
  ]),
  value: item(300),
  evidence: item(500),
  source: url,
});
const page = z.strictObject({
  url,
  title: z.nullable(bounded(300)),
  description: z.nullable(bounded(1000)),
  canonical: z.nullable(url),
  language: z.nullable(bounded(50)),
  purpose: z.enum([
    "home",
    "product",
    "landing",
    "article",
    "pricing",
    "documentation",
    "other",
  ]),
  headings: z.array(item(240)).check(z.maxLength(16)),
  subject: z.nullable(bounded(300)),
  links: z.array(url).check(z.maxLength(200)),
  fingerprint: z.string().check(z.regex(/^[a-f0-9]{64}$/)),
  facts: z.array(fact).check(z.maxLength(25)),
});
export const crawlPage = z.strictObject({
  ...page.shape,
  text: bounded(20000),
});
const discovery = {
  skipped: z.array(z.object({ url: item(2048), reason: item(100) })),
  sitemaps: z.array(url),
  sitemapUrls: z.array(url),
  truncated: z.boolean(),
};
export const crawlState = z.strictObject({
  ...discovery,
  url,
  exclusions: z.array(item(2048)),
  initialized: z.boolean(),
  pending: z.array(z.strictObject({ url, depth: count })),
  pages: z.array(crawlPage).check(z.maxLength(150)),
});
export const crawlReport = z.object({
  ...discovery,
  status: z.enum([
    "idle",
    "queued",
    "running",
    "completed",
    "failed",
    "cancelled",
  ]),
  startedAt: z.nullable(z.string()),
  finishedAt: z.nullable(z.string()),
  error: z.nullable(z.string()),
  processed: count,
  pending: count,
  pages: z.array(
    z.object({
      ...page.shape,
      version: z.int().check(z.positive()),
      change: z.enum(["new", "changed", "unchanged"]),
    }),
  ),
  removed: z.array(url),
});
export type CrawlFact = z.infer<typeof fact>;
export type CrawlPage = z.infer<typeof crawlPage>;
export type CrawlState = z.infer<typeof crawlState>;
export type CrawlReport = z.infer<typeof crawlReport>;

export function supportedFacts(page: CrawlPage) {
  const evidence = [
    page.text,
    page.title,
    page.description,
    page.language,
    ...page.headings,
  ];
  return page.facts.filter(
    (f) =>
      f.source === page.url &&
      (f.kind === "style" || f.evidence.includes(f.value)) &&
      evidence.some((value) => value?.includes(f.evidence)),
  );
}
