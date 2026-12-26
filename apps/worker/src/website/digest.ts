import type { CrawlPage, SiteDigest } from "@repo/contracts";
import { clean } from "./document";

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

function frequency(values: string[]) {
  const tally = new Map<string, number>();
  for (const item of values)
    if (item) tally.set(item, (tally.get(item) ?? 0) + 1);
  return [...tally.entries()].sort(
    ([a, x], [b, y]) => y - x || a.localeCompare(b),
  );
}

export function buildDigest(
  pages: CrawlPage[],
  repository?: { readme: string | null },
): SiteDigest {
  const lengths = pages.map((p) => p.wordCount).filter(Boolean);
  const dates = pages
    .flatMap((p) => [p.published, p.modified])
    .map((value) => Date.parse(value ?? ""))
    .filter(Number.isFinite);
  const sections = frequency(
    pages.map(
      (p) =>
        new URL(p.url).pathname.split("/").filter(Boolean)[0]?.toLowerCase() ??
        "",
    ),
  );
  const categories = [...new Set(pages.flatMap((p) => p.categories))].sort(
    (a, b) => a.localeCompare(b),
  );
  const links = frequency(pages.flatMap((p) => p.links));
  const titleByUrl = new Map(pages.map((p) => [p.url, p.title ?? p.h1]));
  const count = Math.min(12, pages.length);
  const readme = clean(repository?.readme ?? undefined, 600);
  const digest: SiteDigest = {
    totalPages: pages.length,
    averageWordCount: lengths.length
      ? Math.round(lengths.reduce((sum, n) => sum + n, 0) / lengths.length)
      : 0,
    newestDate: dates.length
      ? new Date(Math.max(...dates)).toISOString()
      : null,
    oldestDate: dates.length
      ? new Date(Math.min(...dates)).toISOString()
      : null,
    topSections: sections
      .slice(0, 12)
      .map(([value, count]) => ({ path: clean(value, 60)!, count })),
    categories: categories.slice(0, 20).map((item) => clean(item, 60)!),
    mostLinkedPages: links.slice(0, 10).map(([url, inboundLinks]) => ({
      url,
      title: clean(titleByUrl.get(url) ?? undefined, 90),
      inboundLinks,
    })),
    sampleTitles: Array.from({ length: count }, (_, i) => {
      const page = pages[Math.floor((i * pages.length) / count)]!;
      return clean(page.title ?? page.h1 ?? page.url, 90)!;
    }),
    truncated: false,
    charBudget: 6000,
    charLength: 0,
    ...(repository ? { source: "repo" } : {}),
    ...(readme ? { readme } : {}),
  };
  const groups = [
    digest.sampleTitles,
    digest.mostLinkedPages,
    digest.topSections,
    digest.categories,
  ];
  for (;;) {
    let size = JSON.stringify(digest).length;
    while (digest.charLength !== size) {
      digest.charLength = size;
      size = JSON.stringify(digest).length;
    }
    if (digest.charLength <= digest.charBudget) return digest;
    const group =
      groups.find((list) => list.length > 3) ??
      groups.find((list) => list.length > 0);
    if (!group) return digest;
    digest.truncated = true;
    group.splice(
      group.length > 3
        ? Math.max(3, Math.ceil(group.length * 0.6))
        : group.length - 1,
    );
  }
}
