import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  searchFilters,
  searchIntelligence,
  type GoogleLink,
  type SearchArticle,
  type SearchDay,
  type SearchUpdate,
} from "@repo/contracts";
import { earlier } from "../src/search-history";
import {
  analyzeSearch,
  articleSeries,
  articleSince,
  searchPeriod,
  type SearchInput,
  type SearchRow,
} from "../src/search-intelligence";

const site = "https://photos.invalid/";
const page = site + "blog/item";
const keyword = "item photo";
const end = "2026-03-31";
const ago = (days: number) => earlier(end, days);
const link: GoogleLink = {
  id: randomUUID(),
  grantId: randomUUID(),
  property: {
    service: "search",
    id: "sc-domain:photos.invalid",
    name: "Photos",
    siteUrl: site,
    timeZone: "America/Los_Angeles",
    streamId: null,
  },
  status: "ready",
  error: null,
  lastSyncedAt: end,
  from: ago(120),
  to: end,
  limited: false,
};
const article: SearchArticle = {
  page,
  title: "Item photos",
  keyword,
  publishedAt: ago(30),
  indexedAt: ago(23),
};
const point = (
  days: number,
  impressions: number,
  position: number | null,
  clicks: number,
): SearchDay => ({ date: ago(days), impressions, position, clicks });
const totals = (history: SearchDay[]): SearchRow => ({
  report: "totals",
  query: "",
  page: "",
  history,
  truncated: false,
});
const query = (term: string, history: SearchDay[]): SearchRow => ({
  ...totals(history),
  report: "queries",
  query: term,
});
const pair = (url: string, history: SearchDay[]): SearchRow => ({
  ...query(keyword, history),
  report: "pairs",
  page: url,
});
const landing = (url: string, history: SearchDay[]): SearchRow => ({
  ...totals(history),
  report: "pages",
  page: url,
});
const populated = (days: number) =>
  totals(Array.from({ length: days }, (_, i) => point(i, 100, 4, 3)));

function report(rows: SearchRow[], options: Partial<SearchInput>) {
  return searchIntelligence.parse(
    analyzeSearch({
      site,
      link,
      filters: {},
      dates: searchPeriod(end, {}),
      rows,
      countries: [],
      devices: [],
      provisionalFrom: null,
      limited: false,
      articles: [],
      updates: [],
      tracked: [],
      queued: 0,
      scheduled: false,
      now: end,
      ...options,
    }),
  );
}

test("custom periods order dates, compare adjacent ranges and enforce 800 inclusive days", () => {
  expect(searchPeriod(end, { from: end, to: ago(6) })).toEqual({
    from: ago(6),
    to: end,
    previousFrom: ago(13),
    previousTo: ago(7),
  });
  expect(searchPeriod(end, { from: end })).toMatchObject({
    from: end,
    to: end,
    previousFrom: ago(1),
    previousTo: ago(1),
  });
  expect(
    searchFilters.safeParse({
      from: ago(799),
      to: end,
      country: "ind",
      device: "MOBILE",
    }).success,
  ).toBe(true);
  expect(searchFilters.safeParse({ from: end, to: ago(800) }).success).toBe(
    false,
  );
  expect(searchFilters.safeParse({ from: "2026-02-29" }).success).toBe(false);
  expect(
    searchFilters.safeParse({ country: "IN", device: "mobile" }).success,
  ).toBe(false);
  expect(() => searchPeriod(end, { from: ago(800), to: end })).toThrow(
    RangeError,
  );
  const month = report([populated(62)], {
    dates: searchPeriod(end, { from: "2026-03-01", to: end }),
  });
  expect(month).toMatchObject({
    days: 31,
    reportedDays: 31,
    previousDays: 31,
    historyDays: 62,
    comparable: true,
  });
  const single = report(
    [totals([point(0, 10, 2, 4), point(1, 9, 3, 4), point(2, 11, 2, 5)])],
    { dates: searchPeriod(end, { from: end }) },
  );
  expect(single.dayRank).toEqual({ rank: 2, of: 3 });
});

test("reported zeroes differ from gaps, two releases remain ordered and incomplete previous windows are labelled", () => {
  const dates = searchPeriod(end, { from: ago(6), to: end });
  const entries = populated(11).history.filter(
    (r) => r.date !== ago(4) && r.date !== ago(3),
  );
  const row = totals([...entries, point(3, 0, null, 0)]);
  const first = { ...article, publishedAt: ago(6) },
    second = {
      ...article,
      page: site + "blog/next",
      publishedAt: end + "T23:59:59Z",
    };
  const data = report([row], {
    dates,
    now: ago(-1),
    articles: [
      second,
      first,
      { ...first, page: page + "/?source=site" },
      article,
    ],
  });
  expect(data.releases.map((a) => a.title)).toHaveLength(2);
  expect(data.releases.map((a) => a.publishedAt)).toEqual([
    ago(6),
    second.publishedAt,
  ]);
  expect(data).toMatchObject({
    partial: true,
    comparable: false,
    reportedDays: 6,
    previousDays: 4,
  });
  expect(data.daily[2]).toMatchObject({ reported: false, impressions: 0 });
  expect(data.daily[3]).toMatchObject({
    reported: true,
    impressions: 0,
    position: null,
  });
  expect(data.previous?.impressions).toBe(400);
  expect(report([populated(10)], { dates }).previous).toBeNull();
});

test("independent property totals retain hidden clicks while page and pair variants merge with impression weighting", () => {
  const a = point(2, 10, 2, 1),
    b = point(0, 90, 12, 3);
  const variant = "https://www.photos.invalid/BLOG/item/?source=web";
  const data = report(
    [
      populated(56),
      landing(page, [a]),
      landing(variant, [b]),
      query(keyword, [a]),
      query(" ITEM PHOTO ", [b]),
      pair(page, [a]),
      pair(variant, [b]),
      pair("https://sibling.photos.invalid/blog/item", [a]),
    ],
    {},
  );
  expect(data.metrics.clicks).toBe(84);
  expect(data.unattributed).toBe(80);
  expect(data.pairs).toHaveLength(2);
  expect(data.queries).toHaveLength(1);
  for (const row of [data.queries[0], data.pages[0], data.pairs[0]]) {
    expect(row?.current).toEqual({
      impressions: 100,
      clicks: 4,
      position: 11,
      days: 2,
      ctr: 0.04,
    });
    expect(row?.history.map((p) => p.date)).toEqual([ago(2), end]);
  }
});

test("ranks retain the last observation and positive rank changes mean an improvement", () => {
  const data = report(
    [
      populated(56),
      query(keyword, [
        point(31, 10, 22, 0),
        point(8, 50, 12, 0),
        point(0, 20, 7.6, 0),
      ]),
      query("older", [point(40, 60, 9, 2)]),
      query("untracked", [point(0, 20, 3, 0)]),
    ],
    { tracked: [keyword, "older", "missing"] },
  );
  expect(data.ranks[0]).toMatchObject({
    current: 8,
    previous: 12,
    change: 4,
    change30: 14,
    lastSeen: end,
  });
  expect(data.ranks[1]).toMatchObject({
    current: 9,
    lastSeen: ago(40),
    history: [{ date: ago(40), position: 9 }],
  });
  expect(data.ranks[2]).toMatchObject({
    current: null,
    previous: null,
    change: null,
    lastSeen: null,
    history: [],
  });
  expect(data.wins.some((w) => w.kind === "climber")).toBe(true);
});

test("article series starts at publication, prefers direct reads and falls back to stored history within retention", () => {
  const stored = [point(5, 8, 6, 1)],
    direct = [point(3, 9, 10, 2)];
  expect(articleSince(ago(120), end)).toBe(ago(121));
  expect(articleSince(ago(530), end)).toBe(ago(480));
  const days = articleSeries(stored, direct, ago(120), end);
  expect(days).toHaveLength(118);
  expect(days[0]).toEqual(point(120, 0, null, 0));
  expect(days.at(-1)).toEqual(direct[0]);
  expect(days.at(-3)?.clicks).toBe(0);
  expect(articleSeries(stored, [], ago(530), end).at(-3)).toEqual(stored[0]);
  expect(articleSeries([], [], null, end)).toEqual([]);
});

test("signals use seven reported days and normalize the prior period before checking 25 percent growth", () => {
  const recent = query(keyword, [point(0, 6, 12, 0)]);
  expect(report([populated(14), recent], {}).wins.map((w) => w.kind)).toEqual([
    "striking",
    "new_query",
  ]);
  expect(report([populated(13), recent], {}).wins.map((w) => w.kind)).toEqual([
    "striking",
  ]);
  const signals = (base: number, latest: number) =>
    report(
      [
        populated(56),
        query(keyword, [point(20, base, 25, 0), point(0, latest, 25, 0)]),
      ],
      {},
    ).wins.map((w) => w.kind);
  expect(signals(24, 10)).toContain("trending");
  expect(signals(25, 10)).not.toContain("trending");
  expect(signals(12, 15)).not.toContain("trending");
});

test("low CTR and no-click thresholds are independent and distinct scoped pages can compete", () => {
  const kinds = (n: number, clicks: number) =>
    report(
      [populated(56), query(keyword, [point(0, n, 2, clicks)])],
      {},
    ).opportunities.map((o) => o.kind);
  expect(kinds(25, 0)).toContain("no_clicks");
  expect(kinds(25, 0)).not.toContain("low_ctr");
  expect(kinds(30, 1)).toContain("low_ctr");
  expect(kinds(30, 1)).not.toContain("no_clicks");
  const visits = Array.from({ length: 5 }, (_, i) => point(i, 8, 9, 0));
  const other = Array.from({ length: 5 }, (_, i) =>
    point(i, i === 0 ? 4 : 2, 9, 0),
  );
  const rows = [populated(56), query(keyword, visits), pair(page, visits)];
  const competing = report(
    [...rows, pair(site + "blog/next", other)],
    {},
  ).opportunities.find((o) => o.kind === "competing");
  expect(competing).toMatchObject({ page, otherPage: site + "blog/next" });
  const outside = "https://photos.invalid.example.org/blog/next";
  const foreign = report(
    [...rows, pair(outside, other), landing(outside, visits)],
    {},
  );
  expect(foreign.opportunities.some((o) => o.kind === "competing")).toBe(false);
  expect(foreign.opportunities.some((o) => o.kind === "other_host")).toBe(true);
});

test("decline requires complete comparable periods and no import errors", () => {
  const observations = Array.from({ length: 56 }, (_, i) =>
    point(i, i < 28 ? 1 : 4, 8, i < 28 ? 0 : 1),
  );
  const rows = [
    populated(56),
    landing(page, observations),
    query(keyword, observations),
  ];
  const declines = (options: Partial<SearchInput>) =>
    report(rows, options)
      .opportunities.filter((o) => o.kind.startsWith("declining"))
      .map((o) => o.kind);
  expect(declines({})).toEqual(["declining_page", "declining_query"]);
  expect(declines({ provisionalFrom: end })).toEqual([]);
  expect(declines({ previousLimited: true })).toEqual([]);
  expect(
    declines({ link: { ...link, status: "failed", error: "quota" } }),
  ).toEqual([]);
});

test("guide refresh uses age, query family, weighted rank, active capacity and the update cooldown", () => {
  const rows = [
    populated(14),
    query("best item photo", [point(2, 14, 10, 3)]),
    query(keyword, [point(1, 6, 20, 1)]),
    query("very best tool for item photo", [point(0, 500, 6, 30)]),
  ];
  const refresh = (age: number, updates: SearchUpdate[]) =>
    report(rows, { articles: [{ ...article, publishedAt: ago(age) }], updates })
      .refresh;
  expect(refresh(30, [])).toEqual([
    {
      page,
      title: article.title,
      query: "best item photo",
      impressions: 20,
      position: 13,
      days: 14,
    },
  ]);
  expect(refresh(20, [])).toEqual([]);
  const decision: SearchUpdate = {
    page,
    status: "rejected",
    updatedAt: ago(15),
  };
  expect(refresh(30, [decision])).toEqual([]);
  expect(
    refresh(30, [{ ...decision, status: "completed", updatedAt: ago(45) }]),
  ).toHaveLength(1);
  expect(
    refresh(30, [
      { ...decision, page: site + "queued", keyword, status: "approved" },
    ]),
  ).toEqual([]);
  expect(
    refresh(30, [
      { ...decision, page: site + "queued", status: "pending" },
      { ...decision, page: site + "accepted", status: "active" },
    ]),
  ).toEqual([]);
});

test("the first visitor progression distinguishes queued, live, indexed, shown and clicked", () => {
  expect(report([], { queued: 1 }).road).toMatchObject({
    current: 1,
    title: "First article queued",
  });
  expect(report([], { link: null, articles: [article] }).road).toMatchObject({
    current: 2,
    title: "Connect Search Console",
  });
  expect(
    report([], { articles: [{ ...article, indexedAt: null }] }).road?.current,
  ).toBe(2);
  expect(
    report([], { articles: [article] }).road?.steps.map((s) => s.done),
  ).toEqual([true, true, true, false, false]);
  expect(report([totals([point(0, 1, 8, 0)])], {}).road).toBeNull();
  expect(report([totals([point(0, 1, 8, 1)])], {}).road).toBeNull();
  expect(report([], { rollingImpressions: 1 }).road).toBeNull();
  expect(report([], { allDays: [point(120, 5, 8, 0)] }).road).toBeNull();
});
