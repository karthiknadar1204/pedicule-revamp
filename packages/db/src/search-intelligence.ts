import type {
  GoogleLink,
  SearchArticle,
  SearchDay,
  SearchFilters,
  SearchIntelligence,
  SearchRoad,
  SearchUpdate,
} from "@repo/contracts";
import {
  dailyHistory,
  day,
  earlier,
  fold,
  metrics,
  pageKey,
  searchPeriod,
  sitePage,
  trackedHistory,
} from "./search-history";
import {
  opportunities,
  refreshCandidates,
  searchWins,
} from "./search-opportunities";

export { searchPeriod, articleSeries, articleSince } from "./search-history";

export type SearchRow = {
  report: "totals" | "queries" | "pages" | "pairs";
  query: string;
  page: string;
  history: SearchDay[];
  truncated: boolean;
};
export type SearchInput = {
  site: string;
  link: GoogleLink | null;
  filters: SearchFilters;
  dates: ReturnType<typeof searchPeriod>;
  rows: SearchRow[];
  countries: string[];
  devices: string[];
  provisionalFrom: string | null;
  limited: boolean;
  previousLimited?: boolean;
  articles: SearchArticle[];
  updates: SearchUpdate[];
  tracked: string[];
  queued: number;
  scheduled: boolean;
  now: string;
  allDays?: Pick<SearchDay, "date" | "clicks" | "impressions">[];
  rollingImpressions?: number;
  connectedAt?: string | null;
  rankRows?: Pick<SearchRow, "query" | "history">[];
  signalRows?: Pick<SearchRow, "query" | "history">[];
};

function grouped(rows: SearchRow[]) {
  const groups = new Map<string, SearchRow & { weight: number }>();
  for (const row of rows) {
    if (row.truncated) continue;
    const path = row.page && pageKey(row.page);
    const query = fold(row.query);
    if (row.page && !path) continue;
    const key = JSON.stringify([row.report, query, path]);
    const weight = row.history.reduce((sum, d) => sum + d.impressions, 0);
    const group = groups.get(key);
    const page = row.page.split(/[?#]/)[0]!;
    if (!group) {
      groups.set(key, {
        ...row,
        query,
        page,
        history: [...row.history],
        weight,
      });
      continue;
    }
    group.history.push(...row.history);
    if (weight > group.weight) Object.assign(group, { page, weight });
  }
  return [...groups.values()].map(({ report, query, page, history }) => ({
    report,
    query,
    page,
    history: dailyHistory(history),
  }));
}

function visitorRoad(
  input: SearchInput,
  live: string | null,
  indexed: string | null,
): SearchRoad {
  const google = !!input.link && input.link.status !== "failed";
  const found = !!live && google && !!indexed;
  const steps: SearchRoad["steps"] = [
    {
      key: "connected",
      label: "Site connected",
      done: true,
      at: input.connectedAt ?? null,
    },
    { key: "live", label: "First article live", done: !!live, at: live },
    {
      key: "found",
      label: "Indexed by Google",
      done: found,
      at: found ? indexed : null,
    },
    { key: "seen", label: "First impression", done: false, at: null },
    { key: "visitor", label: "First visitor", done: false, at: null },
  ];
  const current = steps.findIndex((step) => !step.done);
  if (!live)
    return {
      steps,
      current,
      title: input.queued
        ? "First article queued"
        : input.scheduled
          ? "First article scheduled"
          : "Waiting for the first article",
      detail:
        "Published articles appear here as soon as their live URLs are recorded.",
    };
  if (!google)
    return {
      steps,
      current,
      title: "Connect Search Console",
      detail:
        "Your article is live. Google Search Console tracks indexing, impressions and clicks.",
    };
  if (!found)
    return {
      steps,
      current,
      title: "Waiting for Google to index your article",
      detail:
        "Indexing may take several days. Search Console reports can arrive later.",
    };
  return {
    steps,
    current,
    title: "Waiting for the first impression",
    detail:
      "Google has indexed your article. Impressions begin when Google shows it in search results.",
  };
}

export function analyzeSearch(input: SearchInput): SearchIntelligence {
  const { dates, filters, link, site, provisionalFrom, now } = input;
  const { from, to, previousFrom } = dates;
  const days = 1 + (Date.parse(to) - Date.parse(from)) / day;
  const rows = grouped(input.rows);
  const totals = rows.find((r) => r.report === "totals")?.history ?? [];
  const data = totals.filter(
    (row) => row.date >= previousFrom && row.date <= to,
  );
  const current = data.filter((d) => d.date >= from);
  const prior = data.filter((d) => d.date < from);
  const byDate = new Map(current.map((row) => [row.date, row]));
  const segmented = !!(filters.country || filters.device);
  const truncated = input.rows.some((r) => r.truncated);
  const limited = input.limited || !!link?.limited || link?.status === "failed";
  const partial =
    limited ||
    current.length !== days ||
    !!(provisionalFrom && provisionalFrom <= to);
  const comparable =
    !partial && !input.previousLimited && prior.length === days;
  const previous = prior.length >= days / 2 ? metrics(prior) : null;
  const daily = Array.from({ length: days }, (_, index) => {
    const date = earlier(from, -index);
    const row = byDate.get(date);
    return {
      date,
      clicks: row?.clicks ?? 0,
      impressions: row?.impressions ?? 0,
      position: row?.position ?? null,
      reported: !!row,
      provisional: !!(row && provisionalFrom && date >= provisionalFrom),
    };
  });

  const entries = rows
    .filter((r) => r.report !== "totals")
    .map(({ report, page, query, history }) => {
      const series = history.filter(
        (d) => d.date >= previousFrom && d.date <= to,
      );
      return {
        report,
        page,
        query,
        history: series,
        current: metrics(series.filter((d) => d.date >= from)),
        previous: previous && metrics(series.filter((d) => d.date < from)),
      };
    })
    .filter((row) => row.history.length)
    .sort(
      (a, b) =>
        b.current.clicks - a.current.clicks ||
        b.current.impressions - a.current.impressions,
    );
  const pairs: SearchIntelligence["pairs"] = [];
  const queries: SearchIntelligence["queries"] = [];
  const pages: SearchIntelligence["pages"] = [];
  for (const { report, page, query, ...stats } of entries) {
    if (report === "pairs") pairs.push({ query, page, ...stats });
    if (report === "queries") queries.push({ query, ...stats });
    if (report === "pages") pages.push({ page, ...stats });
  }
  const articles = input.articles.filter((a) => sitePage(a.page, site));
  const releases = [
    ...new Map(
      articles
        .filter((a) => {
          const at = a.publishedAt && Date.parse(a.publishedAt);
          return (
            at &&
            at >= Date.parse(from) &&
            at < Date.parse(to) + day &&
            at <= Date.parse(now)
          );
        })
        .map((a) => [pageKey(a.page), a]),
    ).values(),
  ].sort((a, b) => Date.parse(a.publishedAt!) - Date.parse(b.publishedAt!));
  const firstDate = (field: "publishedAt" | "indexedAt") =>
    articles
      .map((a) => a[field])
      .filter((at): at is string => !!at && Date.parse(at) <= Date.parse(now))
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  const live = firstDate("publishedAt");
  const indexed = firstDate("indexedAt");
  const allDays = [...(input.allDays ?? totals)].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const firstImpression = allDays.find((d) => d.impressions > 0)?.date ?? null;
  const firstClick = allDays.find((d) => d.clicks > 0)?.date ?? null;
  const road =
    firstImpression || firstClick || input.rollingImpressions
      ? null
      : visitorRoad(input, live, indexed);
  const dayRank =
    current[0] && days === 1 && !segmented && allDays.length
      ? {
          rank: 1 + allDays.filter((d) => d.clicks > current[0]!.clicks).length,
          of: allDays.length,
        }
      : null;
  const pageQueries = new Set<string>(),
    siteQueries = new Set<string>();
  for (const row of rows) {
    if (row.report !== "pairs") continue;
    pageQueries.add(row.query);
    if (sitePage(row.page, site)) siteQueries.add(row.query);
  }
  const queryRows = rows.filter(
    (row) =>
      row.report === "queries" &&
      (!pageQueries.has(row.query) || siteQueries.has(row.query)),
  );
  const signals =
    input.signalRows?.filter(
      (row) => !pageQueries.has(row.query) || siteQueries.has(row.query),
    ) ?? queryRows;
  const ranks = trackedHistory(input.tracked, input.rankRows ?? queryRows, to);
  const firstTop10 =
    ranks
      .flatMap((rank) =>
        rank.history
          .filter((point) => point.position <= 10)
          .map((point) => point.date),
      )
      .sort()[0] ?? null;
  let totalClicks = 0;
  const hundredthClick =
    allDays.find((point) => (totalClicks += point.clicks) >= 100)?.date ?? null;
  const firsts = [
    { label: "First article published", at: live },
    { label: "First page indexed", at: indexed },
    { label: "First Google impression", at: firstImpression },
    { label: "First Google click", at: firstClick },
    { label: "First top-10 ranking", at: firstTop10 },
    { label: "100th Google click", at: hundredthClick },
  ];
  const datesReported = totals.filter((d) => d.date <= to).map((d) => d.date);
  const summary = metrics(current);
  const result: SearchIntelligence = {
    link,
    ...dates,
    days,
    reportedDays: current.length,
    previousDays: prior.length,
    historyDays: data.length,
    partial,
    comparable,
    truncated,
    segmented,
    provisionalFrom,
    countries: input.countries,
    devices: input.devices,
    metrics: summary,
    previous,
    daily,
    dayRank,
    unattributed: Math.max(
      0,
      summary.clicks - pages.reduce((n, p) => n + p.current.clicks, 0),
    ),
    pairs,
    queries,
    pages,
    releases,
    ranks,
    road,
    wins: limited
      ? []
      : searchWins(signals, datesReported, ranks, articles, firsts, now),
    refresh:
      limited || segmented || (truncated && !input.signalRows)
        ? []
        : refreshCandidates(
            articles,
            input.updates,
            signals,
            datesReported,
            now,
          ),
    opportunities: [],
  };
  if (!limited) result.opportunities = opportunities(result, site);
  return result;
}
