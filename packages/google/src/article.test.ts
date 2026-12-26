import { expect, test } from "bun:test";
import { searchArticleReport, type GoogleProperty } from "@repo/contracts";
import { articleQueries, articleReport } from "./article";
import { GoogleError } from "./request";

const property: GoogleProperty = {
  service: "search",
  id: "sc-domain:example.org",
  name: "Articles",
  siteUrl: null,
  streamId: null,
  timeZone: "America/Los_Angeles",
};
const page =
  "https://www.example.org/blog/photo+(white).html/?utm_source=search#contents";
const from = "2026-07-03",
  to = "2026-11-01",
  checkedAt = to + "T12:00:00Z";
const response = { responseAggregationType: "byPage" };

test("The article filter covers the exact path across scheme, host and tracking variations only", () => {
  const [totals, queries, dates] = articleQueries(property, page, from, to, {
    country: "ind",
    device: "MOBILE",
  });
  expect(totals.dimensions).toBeUndefined();
  expect(totals.rowLimit).toBe(1);
  expect(queries).toMatchObject({ dimensions: ["query"], rowLimit: 250 });
  expect(dates).toMatchObject({ dimensions: ["date"], rowLimit: 500 });
  for (const query of [totals, queries, dates]) {
    expect(query).toMatchObject({
      startDate: from,
      endDate: to,
      type: "web",
      dataState: "final",
    });
    const terms = query.dimensionFilterGroups![0]!.filters!;
    expect(terms[0]).toMatchObject({
      dimension: "page",
      operator: "includingRegex",
    });
    expect(terms.slice(1)).toEqual([
      { dimension: "country", operator: "equals", expression: "ind" },
      { dimension: "device", operator: "equals", expression: "MOBILE" },
    ]);
    const matches = new RegExp(terms[0]!.expression!);
    for (const variant of [
      page,
      "http://example.org/blog/photo+(white).html",
      "https://example.org/blog/photo+(white).html?x=1",
    ])
      expect(variant).toMatch(matches);
    for (const wrong of [
      "https://store.example.org/blog/photo+(white).html",
      "https://example.org/blog/photo+(white).html-old",
      "https://example.org/blog/photo+(white).html/child",
      "https://example.org/?next=/blog/photo+(white).html",
      "https://example.org/blog/photo+(white)Xhtml",
      "https://example.org/blog/photowhite.html",
    ])
      expect(wrong).not.toMatch(matches);
  }
});

test("Article statistics reject unrelated sites, credentials, root URLs and prefixes outside the selected property", () => {
  for (const wrong of [
    "https://example.org/",
    "https://other.invalid/blog/post",
    "https://user:password@example.org/blog/post",
    "file:///blog/post",
  ])
    expect(() => articleQueries(property, wrong, from, to, {})).toThrow(
      GoogleError,
    );
  const folder = { ...property, id: "https://example.org/blog/" };
  expect(articleQueries(folder, page, from, to, {})).toHaveLength(3);
  expect(() =>
    articleQueries(folder, "https://example.org/blogs/post", from, to, {}),
  ).toThrow(GoogleError);
});

test("Article totals include hidden queries, preserve dates with no clicks and sort only the 25 leading searches", () => {
  const queries = Array.from({ length: 250 }, (_, i) => ({
    keys: ["query " + i],
    clicks: i === 2 ? 2 : 1,
    impressions: i + 2,
    position: i + 1,
  }));
  const result = articleReport(page, from, checkedAt, [
    {
      ...response,
      rows: [{ clicks: 300, impressions: 40_000, position: 4.2 }],
    },
    { ...response, rows: queries },
    {
      ...response,
      rows: [
        {
          keys: ["2026-10-28"],
          clicks: 300,
          impressions: 39998,
          position: 4.2,
        },
        { keys: ["2026-07-05"], clicks: 0, impressions: 2, position: 9 },
      ],
    },
  ]);
  expect(searchArticleReport.parse(result)).toEqual(result);
  expect(result).toMatchObject({
    page,
    from,
    to,
    checkedAt,
    clicks: 300,
    impressions: 40_000,
    position: 4.2,
    ctr: 0.0075,
    queryCount: 250,
    unattributed: 49,
  });
  expect(result.queries).toHaveLength(25);
  expect(result.queries[0]).toMatchObject({ query: "query 2", ctr: 0.5 });
  expect(result.queries[1]?.query).toBe("query 249");
  expect(result.days.map((day) => day.date)).toEqual([
    "2026-07-05",
    "2026-10-28",
  ]);
  expect(result.days[0]).toMatchObject({
    clicks: 0,
    impressions: 2,
    position: 9,
  });
});

test("A successful empty article report is distinct from partial or contradictory readings", () => {
  expect(
    articleReport(page, from, checkedAt, [response, response, response]),
  ).toMatchObject({
    clicks: 0,
    impressions: 0,
    position: null,
    ctr: null,
    queries: [],
    days: [],
    queryCount: 0,
  });
  const incomplete = { ...response, metadata: { firstIncompleteDate: to } };
  expect(() =>
    articleReport(page, from, checkedAt, [response, response, incomplete]),
  ).toThrow(GoogleError);
  expect(() =>
    articleReport(page, from, checkedAt, [
      { responseAggregationType: "byProperty" },
      response,
      response,
    ]),
  ).toThrow(GoogleError);
  expect(() =>
    articleReport(page, from, checkedAt, [
      response,
      response,
      { ...response, rows: [{ keys: [from], clicks: 1, impressions: 5 }] },
    ]),
  ).toThrow(GoogleError);
});
