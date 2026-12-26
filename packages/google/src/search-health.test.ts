import { expect, test } from "bun:test";
import { impressionQuery, zeroImpressions } from "./search-health";
import type { GoogleProperty } from "@repo/contracts";

const property: GoogleProperty = {
  service: "search",
  id: "sc-domain:example.org",
  name: "Test",
  siteUrl: null,
  streamId: null,
  timeZone: "America/Los_Angeles",
};
const now = new Date("2026-12-02T12:22:31Z");
test("Search Console checks the article path across URL variants from its indexing day", () => {
  const article = {
    page: "https://www.example.org/blog/a/?locale=fr#title",
    from: "2026-10-01",
  };
  expect(impressionQuery(property, article, now)).toEqual({
    startDate: article.from,
    endDate: "2026-12-02",
    dimensions: ["page"],
    rowLimit: 50,
    dimensionFilterGroups: [
      {
        filters: [
          { dimension: "page", operator: "contains", expression: "/blog/a" },
        ],
      },
    ],
  });
  for (const page of [
    "https://example.org/",
    "https://unrelated.example/guide",
    "file:///test",
    "https://name:pw@example.org/article",
  ])
    expect(() =>
      impressionQuery(property, { ...article, page }, now),
    ).toThrow();
});
test("only complete page-level responses with no impression confirm zero", () => {
  const response = { responseAggregationType: "byPage" };
  expect(zeroImpressions(response)).toBe(true);
  expect(
    zeroImpressions({
      ...response,
      rows: [{ impressions: 0 }, { impressions: 1 }],
    }),
  ).toBe(false);
  expect(zeroImpressions({ ...response, rows: [{}] })).toBe(false);
  expect(
    zeroImpressions({
      ...response,
      metadata: { firstIncompleteDate: "2026-10-01" },
    }),
  ).toBe(false);
  expect(zeroImpressions({ responseAggregationType: "byProperty" })).toBe(
    false,
  );
  expect(zeroImpressions({})).toBe(false);
});
