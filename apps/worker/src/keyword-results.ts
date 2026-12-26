import {
  type KeywordMetric,
  type KeywordOperation,
  type KeywordResponse,
  type ObjectFields,
  type OrganicResult,
  count,
  nonblank,
  object,
  safeUrl,
} from "@repo/contracts";

function text(value: unknown) {
  return nonblank(value) ? value.trim() : null;
}

function number(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function nested(row: ObjectFields, key: string) {
  const field = row[key];
  return object(field) ? field : {};
}

export function keywordMetrics(
  items: ObjectFields[],
  operation: KeywordOperation,
  language: string,
) {
  const expansion = operation === "suggestions" || operation === "related";
  const terms = new Map<string, KeywordMetric>();
  for (const row of items) {
    const data = nested(row, "keyword_data");
    const keyword = (text(row.keyword) ?? text(data.keyword))?.toLowerCase();
    if (!keyword) continue;
    const info = nested(data.keyword_info ? data : row, "keyword_info");
    const properties = nested(
      data.keyword_properties ? data : row,
      "keyword_properties",
    );
    const detectedLanguage = text(properties.detected_language);
    const otherLanguage = properties.is_another_language;
    if (
      otherLanguage === true ||
      (detectedLanguage && detectedLanguage !== language)
    )
      continue;
    const volume = count(info.search_volume) ? info.search_volume : null;
    if (expansion && !volume) continue;
    const previous = terms.get(keyword);
    if (previous && (previous.volume ?? -1) >= (volume ?? -1)) continue;
    const difficulty =
      operation === "difficulty"
        ? row.keyword_difficulty
        : properties.keyword_difficulty;
    const intent = nested(
      data.search_intent_info ? data : row,
      "search_intent_info",
    );
    terms.set(keyword, {
      keyword,
      volume,
      difficulty: count(difficulty) && difficulty <= 100 ? difficulty : null,
      cpc: number(info.cpc),
      competition: number(info.competition),
      intent: text(intent.main_intent),
      detectedLanguage,
      otherLanguage: typeof otherLanguage === "boolean" ? otherLanguage : null,
    });
  }
  const metrics = [...terms.values()];
  return expansion
    ? metrics.sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
    : metrics;
}

export function domainStrength(row: ObjectFields | null) {
  const rank = row?.rank;
  if (rank != null && (!count(rank) || rank > 1000))
    throw new Error("Invalid domain authority");
  return {
    rating: count(rank) ? Math.round(rank / 10) : 0,
    backlinks: count(row?.backlinks) ? row.backlinks : 0,
    referringDomains: count(row?.referring_domains) ? row.referring_domains : 0,
    referringMainDomains: count(row?.referring_main_domains)
      ? row.referring_main_domains
      : 0,
    spamScore: number(row?.backlinks_spam_score),
  };
}

function breadcrumbHost(url: string | null, value: unknown) {
  if (
    !url ||
    !/^https?:\/\/(?:www\.)?google\.[a-z.]+\/(?:url|goto)\?/i.test(url)
  )
    return null;
  const label = text(value)
    ?.replace(/^https?:\/\//i, "")
    .split(/[\s›/]/u)[0];
  return label && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(label)
    ? label.toLowerCase()
    : null;
}

export function organicResults(items: ObjectFields[]) {
  const results: OrganicResult[] = [];
  for (const row of items) {
    if (
      row.type !== "organic" ||
      !count(row.rank_absolute) ||
      !row.rank_absolute
    )
      continue;
    const url = safeUrl(row.url) ? row.url : null;
    results.push({
      position: row.rank_absolute,
      title: text(row.title),
      url,
      domain:
        breadcrumbHost(url, row.breadcrumb) ??
        text(row.domain) ??
        (url && new URL(url).hostname),
      publishedAt: text(row.timestamp),
    });
  }
  return results;
}

function phrases(items: ObjectFields[], type: string, limit: number) {
  const phrases = new Set<string>();
  for (const row of items) {
    if (row.type !== type || !Array.isArray(row.items)) continue;
    for (const value of row.items) {
      const phrase = object(value)
        ? (text(value.title) ?? text(value.seed_question))
        : text(value);
      if (phrase) phrases.add(phrase);
      if (phrases.size === limit) return [...phrases];
    }
  }
  return [...phrases];
}

export function searchFeatures(items: ObjectFields[]) {
  const overview = items.find((row) => row.type === "ai_overview");
  const sources = Array.isArray(overview?.items)
    ? overview.items.filter(object)
    : [];
  if (overview) sources.unshift(overview);
  const aiReferences: NonNullable<KeywordResponse["aiReferences"]> = [];
  const seen = new Set<string>();
  for (const source of sources) {
    if (!Array.isArray(source.references)) continue;
    for (const reference of source.references) {
      if (!object(reference)) continue;
      const url = safeUrl(reference.url) ? reference.url : null;
      const domain = text(reference.domain) ?? (url && new URL(url).hostname);
      if (!domain || seen.has(url ?? domain)) continue;
      seen.add(url ?? domain);
      aiReferences.push({
        domain,
        url,
        title: text(reference.title) ?? text(reference.source),
      });
    }
  }
  return {
    aiOverview: !!overview,
    aiReferences,
    peopleAlsoAsk: phrases(items, "people_also_ask", 8),
    relatedSearches: phrases(items, "related_searches", 10),
    forumBlocks: items.filter((row) => row.type === "discussions_and_forums")
      .length,
  };
}
