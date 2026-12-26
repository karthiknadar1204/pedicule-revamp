import {
  linkCandidates,
  type EvidencePage,
  type EvidenceSheet,
  type EvidenceSite,
  type EvidenceSource,
  type KeywordResponse,
} from "@repo/contracts";
import { overlap } from "./content-order";
import type { ArticleInput } from "./article-runtime";

const hubSections = new Set(
  "blog blogs articles posts news guides guide resources tools free-tools docs insights learn knowledge-base kb category categories tag tags topics archive archives page".split(
    " ",
  ),
);
const common = new Set(
  "the and for with how what why when best top your you are can does from into about guide tips vs versus near free online".split(
    " ",
  ),
);
const irrelevantHeadings = new Set(
  "the and for with that this your you are how what why when can does did will from into about best top guide tips faq faqs conclusion introduction overview summary final thoughts".split(
    " ",
  ),
);
const segmented = (language: string) =>
  /^(?:zh|ja|my|lo|th|km)(?:$|[-_])/i.test(language);

export function words(text: string, language: string) {
  const s = text.toLowerCase();
  if (!segmented(language))
    return s.match(/[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*/gu) ?? [];
  const segments = new Intl.Segmenter(language.split(/[-_]/)[0], {
    granularity: "word",
  }).segment(s);
  return [...segments].filter((w) => w.isWordLike).map((w) => w.segment);
}
const normalize = (domain: string) =>
  domain
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
export function belongsTo(domain: string, own: string) {
  const value = normalize(domain);
  return value === normalize(own) || value.endsWith("." + normalize(own));
}
export function pageKey(url: string) {
  const parsed = new URL(url);
  return (
    normalize(parsed.hostname) +
    parsed.pathname.toLowerCase().replace(/\/+$/, "")
  );
}

export function candidateDepth(page: URL) {
  const path = page.pathname.toLowerCase().split("/").filter(Boolean);
  const [section, sub] = path;
  if (!section) return 0;
  if (
    hubSections.has(section) &&
    (!sub || /^(page|categor(y|ies)|tags?|topics|archive)$/.test(sub))
  )
    return 0;
  if (
    path.length === 2 &&
    /^(categor(y|ies)|tags?|topics|authors?|archive)$/.test(section)
  )
    return 0;
  return path.length;
}
type BriefInput = Pick<
  ArticleInput,
  | "profile"
  | "history"
  | "keyword"
  | "market"
  | "tone"
  | "ownerFacts"
  | "target"
  | "pages"
>;
export function siteContext({
  profile,
  history,
  keyword,
  market: { language },
  tone,
  ownerFacts,
  target,
  pages,
}: BriefInput): EvidenceSite {
  const terms = new Set(words(keyword, language));
  const specific = new Set(
    [...terms].filter(
      (t) => !common.has(t) && t.length >= (segmented(language) ? 1 : 3),
    ),
  );
  const seen = new Set(target ? [pageKey(target)] : []);
  const scored = linkCandidates(pages)
    .flatMap((page) => {
      const url = URL.parse(page.url);
      if (
        !url ||
        !belongsTo(url.hostname, profile.domain) ||
        seen.has(pageKey(page.url))
      )
        return [];
      const depth = candidateDepth(url);
      if (!depth) return [];
      seen.add(pageKey(page.url));
      const snippet = page.keywords.slice(0, 12).join(", ");
      const haystack = new Set(
        words([page.title, snippet, url.pathname].join(" "), language),
      );
      const hits = [...specific].filter((t) => haystack.has(t)).length;
      return [{ url: page.url, title: page.title, snippet, hits, depth }];
    })
    .sort((a, b) => b.hits - a.hits);
  const related = scored.filter(
    (item) => item.hits >= Math.max(1, Math.min(2, specific.size)),
  );
  const selected = related.length
    ? related.slice(0, 12)
    : scored.filter((row) => row.depth >= 2).slice(0, 3);
  const queries = (history.search[0]?.queries ?? [])
    .filter((q) =>
      words(q.query, language).some((t) => t.length > 2 && terms.has(t)),
    )
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 20);
  const ranked = queries.find(
    (q) =>
      q.position > 0 &&
      q.position <= 20 &&
      overlap(keyword, q.query, language) >= 0.8,
  );
  const about = [profile.tagline, profile.about, profile.details]
    .flatMap((value) => {
      const text = value?.trim();
      return text ? [/[.!?。！？…]$/u.test(text) ? text : text + "."] : [];
    })
    .join(" ");
  return {
    name: profile.name,
    url: profile.url,
    about,
    tone,
    ownerFacts,
    rivals: [],
    queries,
    alreadyRanks: ranked
      ? { position: ranked.position, url: target ?? "" }
      : null,
    pages: selected.map(({ url, title, snippet }, i) => ({
      n: i + 1,
      url,
      title,
      snippet,
      why: related.length ? "Shares search terms" : "Closest guide or tool",
      says: [],
    })),
  };
}

function sourceType(host: string, path: string) {
  if (
    /\.(?:edu|gov|mil)(?:\.[a-z]{2})?$|\.ac\.[a-z]{2}$/.test(host) ||
    /^(?:docs|developers?|help|support|learn)\./.test(host) ||
    /\/docs?\//.test(path)
  )
    return "official";
  if (
    /(?:forum|community\.|stackexchange|stackoverflow|discourse|reddit|quora)/.test(
      host,
    )
  )
    return "forum";
  if (
    /\/(?:products?|collections?|shop|p|dp|item|listing)\//.test(path) ||
    /(?:amazon|ebay|etsy|aliexpress|walmart)\./.test(host)
  )
    return "product";
  return /(?:wikipedia|britannica)\./.test(host) ? "reference" : "publisher";
}
export function eligibleHost(
  domain: string,
  path: string,
  own: string,
  intent: string,
) {
  if (
    belongsTo(domain, own) ||
    /(?:^|\.)(?:(?:youtube|facebook|twitter|instagram|x|tiktok|pinterest|linkedin|quora|reddit)\.com|youtu\.be|amazon\.[a-z.]+)$/i.test(
      domain,
    )
  )
    return false;
  return (
    intent === "commercial" ||
    intent === "transactional" ||
    sourceType(domain, path) !== "product"
  );
}
export function rankSources(
  results: NonNullable<KeywordResponse["results"]>,
  own: string,
  intent: string,
) {
  const organic: EvidenceSheet["organic"] = [];
  const priority: string[] = [],
    rest: string[] = [];
  for (const row of results.slice().sort((a, b) => a.position - b.position)) {
    const parsed = row.url && URL.parse(row.url);
    if (
      !parsed ||
      !row.domain ||
      !/^https?:$/.test(parsed.protocol) ||
      parsed.username ||
      parsed.password
    )
      continue;
    const url = parsed.href,
      domain = normalize(row.domain),
      path = parsed.pathname.toLowerCase();
    organic.push({
      position: row.position,
      url,
      domain,
      title: row.title ?? "",
    });
    if (
      !eligibleHost(domain, path, own, intent) ||
      !eligibleHost(normalize(parsed.hostname), path, own, intent)
    )
      continue;
    const tier =
      priority.length < 2 && sourceType(domain, path) === "official"
        ? priority
        : rest;
    tier.push(url);
  }
  return {
    organic: organic.slice(0, 20),
    urls: [...new Set([...priority, ...rest])].slice(0, 20),
  };
}

export function prioritizeSubmitted(
  sources: { url: string }[],
  ranked: string[],
  domain: string,
  intent: string,
) {
  const choices = new Map<string, string>();
  for (const value of [...sources.map((s) => s.url), ...ranked]) {
    const url = URL.parse(value);
    if (
      !url ||
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      !eligibleHost(url.hostname, url.pathname, domain, intent)
    )
      continue;
    url.hash = "";
    const key =
      /^(www\.)?google\.[a-z.]+$/.test(url.hostname) &&
      ["/goto", "/url"].includes(url.pathname)
        ? url.href
        : pageKey(url.href);
    if (!choices.has(key)) choices.set(key, url.href);
    if (choices.size >= 20) break;
  }
  return [...choices.values()];
}

export function* evidenceHashes(text: string, language: string) {
  const tokens = words(text, language);
  for (let i = 0; i <= tokens.length - 8; i++) {
    const phrase = tokens.slice(i, i + 8).join(" ");
    let hash = 2166136261;
    for (let at = 0; at < phrase.length; at++)
      hash = Math.imul(hash ^ phrase.charCodeAt(at), 16777619);
    yield hash >>> 0;
  }
}

export function pageSource(
  page: EvidencePage,
  language: string,
  n: number,
): EvidenceSource {
  const { url, title, publishedAt: date, wordCount, headings } = page;
  const parsed = new URL(url);
  const host = normalize(parsed.hostname);
  const shingles = new Set(evidenceHashes(page.text, language));
  return {
    url,
    n,
    host,
    title,
    date,
    wordCount,
    headings: headings.slice(0, 40),
    shingles: [...shingles],
    type: sourceType(host, parsed.pathname.toLowerCase()),
  };
}
export function competitorCoverage(
  sources: EvidenceSource[],
  keyword: string,
  language: string,
) {
  const excluded = new Set([
    ...irrelevantHeadings,
    ...words(keyword, language),
  ]);
  const counts = new Map<string, { topic: string; sources: number }>();
  for (const page of sources) {
    const seen = new Set<string>();
    for (const heading of page.headings) {
      const key = words(heading, language)
        .filter((x) => x.length > 2 && !excluded.has(x))
        .sort()
        .join(" ");
      if (key.length < 4 || seen.has(key)) continue;
      seen.add(key);
      const entry = counts.get(key) ?? {
        topic: heading.trim().slice(0, 80),
        sources: 0,
      };
      entry.sources++;
      counts.set(key, entry);
    }
  }
  const coverage = [...counts.values()]
    .sort((a, b) => b.sources - a.sources)
    .slice(0, 40);
  const sizes = sources
    .map((p) => p.wordCount)
    .filter((n) => n > 150)
    .sort((a, b) => a - b);
  const middle = sizes[Math.floor(sizes.length / 2)];
  return {
    coverage,
    medianWords: middle
      ? Math.min(1800, Math.max(700, Math.round(middle * 1.1)))
      : 1200,
  };
}
