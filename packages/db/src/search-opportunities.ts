import type {
  SearchArticle,
  SearchDay,
  SearchIntelligence,
  SearchMetrics,
  SearchOpportunity,
  SearchRank,
  SearchRefresh,
  SearchUpdate,
  SearchWin,
} from "@repo/contracts";
import { day, fold, metrics, pageKey, sitePage } from "./search-history";

const benchmarks = [
  0, 0.27, 0.15, 0.11, 0.08, 0.07, 0.05, 0.04, 0.03, 0.03, 0.025,
];

function ctrGap(row: SearchMetrics) {
  const benchmark = benchmarks[Math.round(row.position ?? 0)];
  return row.impressions >= 30 &&
    row.ctr !== null &&
    benchmark &&
    row.ctr < benchmark / 2
    ? benchmark
    : null;
}

const sustained = (row: SearchMetrics) =>
  row.impressions >= 30 && row.days >= 5;
const near = (row: SearchMetrics) =>
  row.position !== null &&
  row.position >= 8 &&
  row.position <= 20 &&
  row.impressions >= 5;
type Query = { query: string; history: SearchDay[] };
function windowed(rows: Query[], dates: string[]) {
  const included = new Set(dates);
  return rows
    .map(({ query, history }) => ({
      query,
      ...metrics(history.filter((d) => included.has(d.date))),
    }))
    .filter((row) => row.impressions > 0)
    .sort((a, b) => b.impressions - a.impressions);
}

export function searchWins(
  rows: Query[],
  dates: string[],
  ranks: SearchRank[],
  releases: SearchArticle[],
  firsts: { label: string; at: string | null }[],
  now: string,
) {
  const wins: SearchWin[] = [];
  const recent = windowed(rows, dates.slice(-7));
  const priorDays = dates.slice(-28, -7);
  const prior = new Map(
    windowed(rows, priorDays).map((item) => [item.query, item.impressions]),
  );
  const week = Date.parse(now) - day * 7;
  const fresh = (at: string | null) =>
    at !== null && Date.parse(at) >= week && Date.parse(at) <= Date.parse(now);
  for (const { at, label } of firsts) {
    if (fresh(at))
      wins.push({
        kind: "milestone",
        query: null,
        headline: label,
        detail: at!.slice(0, 10),
      });
  }
  const striking = recent.find(near);
  if (striking)
    wins.push({
      kind: "striking",
      query: striking.query,
      headline: "Close to the first page",
      detail: `${striking.impressions} impressions at average position ${striking.position!.toFixed(1)}.`,
    });
  const climbed = ranks
    .filter((r) => r.change30 !== null && r.change30 > 0)
    .sort((a, b) => b.change30! - a.change30!)[0];
  if (climbed)
    wins.push({
      kind: "climber",
      query: climbed.query,
      headline: "Ranking improved",
      detail: `Up ${climbed.change30} to position ${climbed.current} over 30 days.`,
    });
  let gain = 0;
  let trending: SearchWin | null = null;
  for (const row of recent) {
    const base = prior.get(row.query);
    if (!base || row.impressions < 10) continue;
    const weekly = (base / priorDays.length) * 7;
    const growth = (row.impressions - weekly) / weekly;
    if (weekly < 5 || growth < 0.25 || growth <= gain) continue;
    gain = growth;
    trending = {
      kind: "trending",
      query: row.query,
      headline: "Growing query",
      detail: `${row.impressions} impressions over seven reported days, up ${Math.round(growth * 100)}% against the earlier weekly average.`,
    };
  }
  if (trending) wins.push(trending);
  const entrants = recent.filter(
    (row) => row.impressions >= 5 && !prior.has(row.query),
  );
  if (priorDays.length >= 7 && entrants[0])
    wins.push({
      kind: "new_query",
      query: entrants[0].query,
      headline:
        entrants.length === 1
          ? "New search query"
          : `${entrants.length} new search queries`,
      detail: `${entrants[0].impressions} impressions in the last seven reported days.`,
    });
  const gap = recent.find(ctrGap);
  if (gap)
    wins.push({
      kind: "ctr_gap",
      query: gap.query,
      headline: "Low click-through rate",
      detail: `Position ${Math.round(gap.position!)} received ${gap.clicks} clicks from ${gap.impressions} impressions.`,
    });
  const noClicks = recent.find((row) => !row.clicks && row.impressions >= 25);
  if (noClicks)
    wins.push({
      kind: "zero_click",
      query: noClicks.query,
      headline: "Visible without clicks",
      detail: `${noClicks.impressions} impressions without a click.`,
    });
  const indexed = releases.filter((r) => fresh(r.indexedAt)).length;
  const published = releases.filter((r) => fresh(r.publishedAt)).length;
  if (indexed)
    wins.push({
      kind: "indexed",
      query: null,
      headline: "Newly indexed",
      detail: `${indexed} indexed in the last week.`,
    });
  if (published)
    wins.push({
      kind: "shipped",
      query: null,
      headline: "Newly published",
      detail: `${published} published in the last week.`,
    });
  return wins.slice(0, 4);
}

const words = (s: string) => s.split(/[^\p{L}\p{N}.]+/u).filter(Boolean);

export function refreshCandidates(
  articles: SearchArticle[],
  updates: SearchUpdate[],
  rows: Query[],
  dates: string[],
  now: string,
) {
  const pending = updates.filter((update) =>
    ["pending", "approved", "in_progress", "active"].includes(update.status),
  );
  const slots = 2 - pending.length;
  if (!dates.length || slots <= 0) return [];
  const time = Date.parse(now);
  const blocked = new Set(
    updates
      .filter(
        (update) =>
          pending.includes(update) ||
          time - Date.parse(update.updatedAt) < 45 * day,
      )
      .map((update) => pageKey(update.page)),
  );
  const active = new Set(pending.map((update) => fold(update.keyword ?? "")));
  const window = dates.slice(-14);
  const performance = windowed(rows, window).map((row) => ({
    ...row,
    tokens: words(row.query),
  }));
  const results: SearchRefresh[] = [];
  for (const article of articles) {
    const keyword = fold(article.keyword ?? ""),
      tokens = words(keyword);
    const at = article.publishedAt && Date.parse(article.publishedAt);
    if (
      !at ||
      time - at < 21 * day ||
      !tokens.length ||
      active.has(keyword) ||
      blocked.has(pageKey(article.page))
    )
      continue;
    const family = performance.filter(
      (row) =>
        row.query === keyword ||
        (tokens.length >= 2 &&
          row.tokens.length <= tokens.length + 3 &&
          tokens.every((word) => row.tokens.includes(word))),
    );
    const best = family[0];
    if (!best) continue;
    const impressions = family.reduce((n, r) => n + r.impressions, 0);
    if (impressions < 10) continue;
    const position =
      family.reduce((n, r) => n + (r.position ?? 0) * r.impressions, 0) /
      impressions;
    if (position >= 5 && position <= 20)
      results.push({
        page: article.page,
        title: article.title,
        query: best.query,
        impressions,
        position: Number(position.toFixed(1)),
        days: window.length,
      });
  }
  return results.sort((a, b) => b.impressions - a.impressions).slice(0, slots);
}

export function opportunities(report: SearchIntelligence, site: string) {
  const result: SearchOpportunity[] = [];
  const pairs = new Map<string, SearchIntelligence["pairs"]>();
  for (const pair of report.pairs) {
    const peers = pairs.get(pair.query) ?? [];
    peers.push(pair);
    pairs.set(pair.query, peers);
  }
  for (const { page, current, previous } of report.pages) {
    const target = { page, query: null, otherPage: null };
    if (!sitePage(page, site)) {
      if (sustained(current))
        result.push({
          ...target,
          kind: "other_host",
          evidence: `${current.impressions} impressions were outside the project website.`,
          action:
            "Check the property scope before using this traffic for content planning.",
        });
      continue;
    }
    if (
      report.comparable &&
      previous &&
      sustained(previous) &&
      previous.clicks >= 5 &&
      current.days &&
      current.clicks <= previous.clicks * 0.75
    )
      result.push({
        ...target,
        kind: "declining_page",
        evidence: `Clicks fell from ${previous.clicks} to ${current.clicks} across consecutive ${report.days}-day periods.`,
        action: "Review indexing, then compare the queries that lost traffic.",
      });
    if (
      sustained(current) &&
      current.position !== null &&
      current.position >= 5 &&
      current.position <= 20
    )
      result.push({
        ...target,
        kind: "near",
        evidence: `${current.impressions} impressions at position ${current.position.toFixed(1)}.`,
        action:
          "Review the top queries and make the relevant answers easier to find.",
      });
  }
  for (const { query, current, previous } of report.queries) {
    const all = pairs.get(query) ?? [];
    const valid = all
      .filter((row) => sitePage(row.page, site) && row.current.impressions > 0)
      .sort((a, b) => b.current.impressions - a.current.impressions);
    const best = valid[0];
    if (!best && all.some((row) => row.current.impressions > 0)) continue;
    const target = { query, page: best?.page ?? null, otherPage: null };
    function add(
      kind: SearchOpportunity["kind"],
      evidence: string,
      action: string,
    ) {
      result.push({
        ...target,
        kind,
        evidence,
        action: best
          ? action
          : "Check the landing page for this query in Search Console before making changes.",
      });
    }
    if (report.comparable && previous) {
      if (
        !previous.impressions &&
        current.impressions >= 5 &&
        report.days >= 7 &&
        !report.truncated
      )
        add(
          "new_query",
          `${current.impressions} impressions after no reports in the preceding period.`,
          "Check whether the page answers this query.",
        );
      if (
        previous.impressions >= 5 &&
        current.impressions >= 10 &&
        current.impressions >= previous.impressions * 1.25
      )
        add(
          "growing",
          `Impressions rose from ${previous.impressions} to ${current.impressions}.`,
          "Review how the landing page answers this growing query.",
        );
      if (
        sustained(previous) &&
        current.days > 0 &&
        current.impressions <= previous.impressions * 0.75 &&
        previous.impressions - current.impressions >= 10
      )
        add(
          "declining_query",
          `Impressions fell from ${previous.impressions} to ${current.impressions}.`,
          "Check for ranking changes and outdated information.",
        );
    }
    if (!current.clicks && current.impressions >= 25)
      add(
        "no_clicks",
        `${current.impressions} impressions without a click.`,
        "Compare the title and snippet with the search intent.",
      );
    const benchmark = ctrGap(current);
    if (benchmark)
      add(
        "low_ctr",
        `${(current.ctr! * 100).toFixed(1)}% CTR across ${current.impressions} impressions. The position ${Math.round(current.position!)} benchmark is ${Number((benchmark * 100).toFixed(1))}%.`,
        "Check whether the title explains what this page offers.",
      );
    if (!best) continue;
    const rival = valid.find(
      (row) =>
        row !== best &&
        row.current.days >= 5 &&
        row.current.impressions >=
          Math.max(10, best.current.impressions * 0.25),
    );
    if (rival && best.current.days >= 5) {
      result.push({
        ...target,
        kind: "competing",
        otherPage: rival.page,
        evidence: `Two pages earned ${best.current.impressions} and ${rival.current.impressions} impressions for the same query.`,
        action:
          "Compare the pages’ intent and internal links before consolidating.",
      });
    } else if (
      sustained(best.current) &&
      best.current.position !== null &&
      best.current.position > 10 &&
      words(query).length >= 2 &&
      words(query).length <= 8
    )
      add(
        "expand",
        `${best.current.impressions} impressions across ${best.current.days} days at position ${best.current.position.toFixed(1)}.`,
        "Check for a missing section on the landing page.",
      );
  }
  return result;
}
