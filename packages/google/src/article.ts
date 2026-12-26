import {
  searchconsole,
  type searchconsole_v1,
} from "@googleapis/searchconsole";
import type {
  GoogleProperty,
  SearchArticleReport,
  SearchFilters,
} from "@repo/contracts";
import { inspectionQuery } from "./inspection";
import { authorized, GoogleError, request } from "./request";

type Query = searchconsole_v1.Schema$SearchAnalyticsQueryRequest;
type Response = searchconsole_v1.Schema$SearchAnalyticsQueryResponse;
const lifetime = 6 * 60 * 60_000;
const cache = new Map<string, SearchArticleReport>();

function pageExpression(property: GoogleProperty, page: string) {
  const url = URL.parse(page);
  if (!url || !["http:", "https:"].includes(url.protocol))
    throw new GoogleError("invalid");
  const prefix = URL.parse(property.id);
  const host = url.host.replace(/^www\./, "");
  if (prefix?.host && prefix.host.replace(/^www\./, "") === host) {
    url.protocol = prefix.protocol;
    url.host = prefix.host;
  }
  inspectionQuery(property, url.href);
  const path = url.pathname.replace(/\/+$/, "");
  if (!path) throw new GoogleError("invalid");
  const literal = (host + path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return "^https?://(www\\.)?" + literal + "/?([?#].*)?$";
}

export function articleQueries(
  property: GoogleProperty,
  page: string,
  from: string,
  to: string,
  filters: SearchFilters,
): [Query, Query, Query] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || from > to)
    throw new GoogleError("invalid");
  const terms = [
    {
      dimension: "page",
      operator: "includingRegex",
      expression: pageExpression(property, page),
    },
  ];
  if (filters.country)
    terms.push({
      dimension: "country",
      operator: "equals",
      expression: filters.country,
    });
  if (filters.device)
    terms.push({
      dimension: "device",
      operator: "equals",
      expression: filters.device,
    });
  const shared = {
    startDate: from,
    endDate: to,
    type: "web",
    dataState: "final",
    dimensionFilterGroups: [{ filters: terms }],
  };
  return [
    { ...shared, rowLimit: 1 },
    { ...shared, dimensions: ["query"], rowLimit: 250 },
    { ...shared, dimensions: ["date"], rowLimit: 500 },
  ];
}

function numbers(row: searchconsole_v1.Schema$ApiDataRow) {
  const { clicks, impressions, position } = row;
  if (
    clicks == null ||
    impressions == null ||
    !Number.isSafeInteger(clicks) ||
    clicks < 0 ||
    !Number.isSafeInteger(impressions) ||
    impressions < 0
  )
    throw new GoogleError("invalid");
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : null,
    position: impressions ? (position ?? null) : null,
  };
}

export function articleReport(
  page: string,
  from: string,
  checkedAt: string,
  [totals, queries, dates]: [Response, Response, Response],
) {
  const to = checkedAt.slice(0, 10);
  for (const data of [totals, queries, dates]) {
    if (
      data.responseAggregationType !== "byPage" ||
      data.metadata?.firstIncompleteDate
    )
      throw new GoogleError("invalid");
  }
  const all = (queries.rows ?? [])
    .map((row) => {
      const query = row.keys?.[0];
      if (!query) throw new GoogleError("invalid");
      return { query, ...numbers(row) };
    })
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  const days = (dates.rows ?? [])
    .map((row) => {
      const date = row.keys?.[0];
      if (
        !date ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        date < from ||
        date > to
      )
        throw new GoogleError("invalid");
      const { clicks, impressions, position } = numbers(row);
      return { date, clicks, impressions, position };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const total = totals.rows?.[0];
  if (!total && (days.length || all.length)) throw new GoogleError("invalid");
  const summary = numbers(total ?? { clicks: 0, impressions: 0 });
  return {
    page,
    from,
    to,
    checkedAt,
    ...summary,
    days,
    queries: all.slice(0, 25),
    queryCount: all.length,
    unattributed: Math.max(
      0,
      summary.clicks - all.reduce((sum, row) => sum + row.clicks, 0),
    ),
  };
}

export async function articleStats(
  token: string,
  property: GoogleProperty,
  scope: string,
  page: string,
  from: string,
  filters: SearchFilters,
): Promise<SearchArticleReport> {
  const now = Date.now();
  const checkedAt = new Date(now).toISOString();
  const [totals, queries, days] = articleQueries(
    property,
    page,
    from,
    checkedAt.slice(0, 10),
    filters,
  );
  const key = JSON.stringify([
    scope,
    property.id,
    from,
    page,
    filters.country,
    filters.device,
  ]);
  for (const [id, entry] of cache)
    if (Date.parse(entry.checkedAt) <= now - lifetime) cache.delete(id);
  const cached = cache.get(key);
  if (cached) return cached;
  const data = await request(async () => {
    const client = searchconsole({ version: "v1", ...authorized(token) });
    async function load(requestBody: Query) {
      const { data } = await client.searchanalytics.query({
        siteUrl: property.id,
        requestBody,
      });
      return data;
    }
    return Promise.all([load(totals), load(queries), load(days)]);
  });
  const result = articleReport(page, from, checkedAt, data);
  cache.set(key, result);
  return result;
}
