import { z } from "zod/mini";
import { bounded, item } from "./text";

const url = item(2048);
const count = z.int().check(z.nonnegative());
const date = z.nullable(item(96));
const titles = z.array(item(300));

export const crawlPage = z.object({
  url,
  exact: z.boolean(),
  title: z.nullable(item(300)),
  description: z.nullable(item(1000)),
  h1: z.nullable(item(300)),
  headings: titles,
  headingLevels: z.array(z.union([z.literal(2), z.literal(3)])),
  language: z.nullable(item(50)),
  canonical: z.nullable(url),
  brand: z.nullable(item(160)),
  published: date,
  modified: date,
  purpose: z.enum([
    "home",
    "article",
    "documentation",
    "pricing",
    "product",
    "feature",
    "service",
    "landing",
    "other",
  ]),
  links: z.array(url).check(z.maxLength(200)),
  categories: z.array(item(120)),
  navigation: z.array(z.object({ text: item(180), url })),
  structuredTypes: z.array(item(80)),
  structuredData: z.array(item(500)),
  text: bounded(20000),
  wordCount: count,
  fingerprint: item(64),
});
export type CrawlPage = z.infer<typeof crawlPage>;

export const siteDigest = z.object({
  totalPages: count,
  averageWordCount: count,
  newestDate: date,
  oldestDate: date,
  topSections: z.array(z.object({ path: item(60), count })),
  categories: z.array(item(60)),
  mostLinkedPages: z.array(
    z.object({ url, title: z.nullable(item(90)), inboundLinks: count }),
  ),
  sampleTitles: z.array(item(90)),
  truncated: z.boolean(),
  charBudget: count,
  charLength: count,
  source: z.optional(z.literal("repo")),
  readme: z.optional(item(600)),
});
export type SiteDigest = z.infer<typeof siteDigest>;

export function linkCandidates(
  pages: Pick<CrawlPage, "exact" | "url" | "title" | "headings">[],
) {
  return pages.flatMap((page) =>
    page.exact && page.title && page.title.trim().length > 2
      ? [
          {
            url: page.url,
            title: page.title.trim(),
            keywords: page.headings.slice(0, 6),
          },
        ]
      : [],
  );
}
