import { createHash } from "node:crypto";
import {
  bestRank,
  keywordLanguage,
  keywordLocations,
  keywordCountry,
  keywordQuoteMicros,
  normalizeKeywords,
  type KeywordRequest,
  type KeywordInput,
  type KeywordRates,
  type KeywordCountry,
  type KeywordHistory,
  type TrackedKeyword,
  type KeywordMetric,
  type KeywordReceipt,
} from "@repo/contracts";
import type { KeywordTask, TrackedTerm } from "./keyword-schema";
import { WorkspaceError } from "./tenant";

export type Market = { country: KeywordCountry; language: string };
export const day = 86_400_000;
export function invalid(): never {
  throw new WorkspaceError(400, "INVALID_INPUT");
}
export function validateMarket(market: Market) {
  if (!keywordLanguage(market.country, market.language)) invalid();
  return { country: market.country, language: market.language };
}
export function defaultMarket(market: string, language: string): Market {
  const country =
    keywordCountry.options.find((k) =>
      [k, keywordLocations[k].country, keywordLocations[k].label].some(
        (v) => v.toLowerCase() === market.trim().toLowerCase(),
      ),
    ) ?? "US";
  const languages = new Intl.DisplayNames("en", { type: "language" });
  const selected = keywordLocations[country].languages.find(
    (l) =>
      l === language.toLowerCase() ||
      languages.of(l)?.toLowerCase() === language.toLowerCase(),
  );
  return {
    country,
    language: selected ?? keywordLocations[country].languages[0]!,
  };
}
export function canonical(request: KeywordRequest): KeywordRequest {
  const { operation, limit, depth, fresh } = request;
  const terms = normalizeKeywords(request.keywords);
  const max =
    operation === "difficulty"
      ? 1000
      : ["overview", "volume"].includes(operation)
        ? 700
        : operation === "rank"
          ? 100
          : 1;
  if (operation !== "domain" && (!terms.length || terms.length > max))
    invalid();
  if (depth === 20 && operation !== "snapshot") invalid();
  if (operation === "rank" && depth === 10) invalid();
  return {
    ...validateMarket(request),
    operation,
    keywords: operation === "domain" ? [] : terms,
    limit: operation === "suggestions" || operation === "related" ? limit : 100,
    depth:
      operation === "rank" || operation === "live" || depth === 20 ? depth : 10,
    fresh,
  };
}
export function fingerprint(input: KeywordInput) {
  const { operation, domain, keywords, country, language } = input;
  const group =
    operation === "domain"
      ? [domain]
      : [
          operation === "volume" ? "overview" : operation,
          domain,
          country,
          language,
          [...keywords].sort(),
          ...(input.depth === 20 ? [20] : []),
        ];
  return createHash("sha256").update(JSON.stringify(group)).digest("hex");
}
export function cacheMatch(row: KeywordTask, input: KeywordInput, at: Date) {
  if (
    row.status !== "complete" ||
    !row.settledAt ||
    !row.response ||
    row.fingerprint !== fingerprint(input)
  )
    return false;
  if (["rank", "live"].includes(input.operation)) return false;
  const ttl = input.operation === "snapshot" ? day : 30 * day;
  if (at.getTime() - row.settledAt.getTime() >= ttl) return false;
  return (
    input.limit <= row.input.limit ||
    (row.response.returned ?? row.response.metrics?.length ?? 0) <
      row.input.limit
  );
}
export function estimate(input: KeywordInput, rates: KeywordRates) {
  const posted = keywordQuoteMicros(input, rates);
  return input.operation === "rank" && input.depth === 30
    ? posted + keywordQuoteMicros({ ...input, depth: 100 }, rates)
    : posted;
}
export function receipt(row: KeywordTask): KeywordReceipt {
  const { id, input, response, status, reason, source, createdAt, postedAt } =
    row;
  return {
    id,
    input,
    response,
    status,
    reason,
    source,
    createdAt: createdAt.toISOString(),
    postedAt: postedAt?.toISOString() ?? null,
  };
}
export function measurements(rows: KeywordTask[]) {
  const latest = new Map<string, KeywordMetric>();
  for (const row of rows) {
    if (row.status !== "complete") continue;
    for (const metric of row.response?.metrics ?? []) {
      const recent = latest.get(metric.keyword);
      if (!recent) {
        latest.set(metric.keyword, { ...metric });
        continue;
      }
      recent.difficulty ??= metric.difficulty;
      recent.volume ??= metric.volume;
      recent.cpc ??= metric.cpc;
      recent.competition ??= metric.competition;
      recent.intent ??= metric.intent;
      recent.detectedLanguage ??= metric.detectedLanguage;
      recent.otherLanguage ??= metric.otherLanguage;
    }
  }
  return [...latest.values()];
}
export function trackedRanks(
  terms: TrackedTerm[],
  rows: KeywordTask[],
  competitors: string[],
  at: Date,
): TrackedKeyword[] {
  const records = new Map<string, KeywordHistory[]>(),
    pending = new Set<string>();
  for (const row of rows) {
    const { input, response } = row;
    if (input.operation !== "rank") continue;
    const keyword = input.keywords[0]!;
    if (row.nextAt || row.status === "uncertain") pending.add(keyword);
    if (row.status !== "complete" || !response?.results || !row.settledAt)
      continue;
    const best = bestRank(response.results, input.domain);
    if (!best && input.depth < 100) continue;
    const history = records.get(keyword) ?? [];
    history.push({
      checkedAt: row.settledAt.toISOString(),
      depth: input.depth,
      position: best?.position ?? null,
      url: best?.url ?? null,
      competitors: competitors.map((domain) => {
        const match = bestRank(response.results!, domain);
        return {
          domain,
          position: match?.position ?? null,
          url: match?.url ?? null,
        };
      }),
      aiOverview: input.sweep ? (response.aiOverview ?? false) : null,
      aiReferences: response.aiReferences ?? [],
    });
    records.set(keyword, history);
  }
  const volumes = new Map(measurements(rows).map((m) => [m.keyword, m.volume]));
  return terms
    .map((term) => {
      const history = (records.get(term.keyword) ?? []).sort((a, b) =>
        a.checkedAt.localeCompare(b.checkedAt),
      );
      const last = history.at(-1);
      function delta(days: number) {
        const prior = history
          .filter(
            (point) => Date.parse(point.checkedAt) <= at.getTime() - days * day,
          )
          .at(-1);
        return last?.position != null && prior?.position != null
          ? prior.position - last.position
          : null;
      }
      return {
        ...term,
        history,
        pending: pending.has(term.keyword),
        checkedAt: last?.checkedAt ?? null,
        position: last?.position ?? null,
        url: last?.url ?? null,
        change7: delta(7),
        change30: delta(30),
      };
    })
    .sort(
      (a, b) =>
        (a.position ?? Infinity) - (b.position ?? Infinity) ||
        (volumes.get(b.keyword) ?? b.reported?.volume ?? -1) -
          (volumes.get(a.keyword) ?? a.reported?.volume ?? -1) ||
        a.keyword.localeCompare(b.keyword),
    );
}
