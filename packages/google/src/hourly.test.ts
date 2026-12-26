import { expect, test } from "bun:test";
import type { GoogleRequest } from "@repo/contracts";
import { GoogleError } from "./request";
import {
  hourlyQuery,
  hourCache,
  readHours,
  rolling24,
  skipClippedDay,
} from "./hourly";
import { searchBatch, searchQuery } from "./reports";

const query: GoogleRequest = {
  property: {
    service: "search",
    id: "sc-domain:photos.invalid",
    siteUrl: "https://photos.invalid/",
    name: "Photos",
    streamId: null,
    timeZone: "America/Los_Angeles",
  },
  from: "2026-10-25",
  to: "2026-11-01",
  offset: 0,
  report: "totals",
  fresh: true,
};

test("A recent property request includes the partial day, independently of the query cap", () => {
  expect(searchQuery(query)).toMatchObject({
    type: "web",
    dataState: "all",
    aggregationType: "byProperty",
    dimensions: ["date"],
  });
  const rows = ["2026-10-29", "2026-10-30", query.to].map((date) => ({
    keys: [date],
    clicks: 1,
    impressions: 10,
  }));
  const batch = searchBatch(query, {
    rows,
    metadata: { firstIncompleteDate: "2026-10-30" },
  });
  expect(batch.rows.map((r) => r.provisional)).toEqual([false, true, true]);
  expect(batch.limited).toBeFalse();
  const settled = { ...query, fresh: false };
  expect(searchQuery(settled).dataState).toBe("final");
  expect(
    searchBatch(settled, { rows }).rows.every((r) => !r.provisional),
  ).toBeTrue();
  expect(searchBatch(query, {}).rows).toEqual([]);
});

test("Query/page reports preserve country, device and raw offsets and reject ambiguous aggregates", () => {
  const pairs: GoogleRequest = { ...query, report: "pairs", offset: 1000 };
  expect(searchQuery(pairs)).toMatchObject({
    dimensions: ["date", "query", "page", "country", "device"],
    aggregationType: "auto",
    startRow: 1000,
  });
  const keys = [
    query.to,
    "photo editor",
    "https://photos.invalid/editor",
    "IND",
    "mobile",
  ];
  const rows = Array.from({ length: 1000 }, (_, index) => ({
    keys: [...keys.slice(0, 1), "photo editor " + index, ...keys.slice(2)],
    clicks: 0,
    impressions: 5,
    position: 3.5,
  }));
  const result = searchBatch(pairs, { rows });
  expect(result.next).toBe(2000);
  expect(result.rows[0]).toMatchObject({
    source: keys[2],
    country: "ind",
    device: "MOBILE",
    position: 3.5,
    key: "photo editor 0",
  });
  expect(() =>
    searchBatch(pairs, { rows, responseAggregationType: "byProperty" }),
  ).toThrow(GoogleError);
  expect(() =>
    searchBatch(pairs, {
      rows: [{ keys: keys.slice(0, 4), clicks: 1, impressions: 9 }],
    }),
  ).toThrow(GoogleError);
});

const now = Date.parse("2026-11-01T11:30:00Z");
const sample = [
  ["2026-10-30T04:00:00-07:00", 7],
  ["2026-10-30T05:00:00-07:00", 2],
  ["2026-10-31T04:00:00-07:00", 3],
  ["2026-10-31T05:00:00-07:00", 5],
  ["2026-11-01T01:00:00-07:00", 6],
  ["2026-11-01T01:00:00-08:00", 8],
] as const;
const rows = sample
  .map(([key, clicks]) => ({ keys: [key], clicks, impressions: 10 }))
  .reverse();

test("Hourly imports drop the clipped first date, preserve both Pacific 1 AM offsets and leave missing hours absent", () => {
  expect(hourlyQuery(now, 11, {})).toEqual({
    startDate: "2026-10-21",
    endDate: "2026-11-01",
    dimensions: ["hour"],
    type: "web",
    dataState: "hourly_all",
    rowLimit: 1000,
  });
  const hours = readHours({
    rows,
    metadata: { firstIncompleteHour: sample[5][0] },
  });
  expect(hours.map((hour) => hour.at)).toEqual(sample.map(([key]) => key));
  expect(hours.map((hour) => hour.provisional)).toEqual([
    false,
    false,
    false,
    false,
    false,
    true,
  ]);
  expect(skipClippedDay(hours)).toEqual(hours.slice(2));
  expect(skipClippedDay(hours.slice(0, 2))).toEqual([]);
  expect(readHours({})).toEqual([]);
  expect(readHours({ rows: [{ keys: ["invalid"] }] })).toEqual([]);
  expect(() =>
    readHours({ rows: [{ keys: [sample[5][0]], clicks: -1 }] }),
  ).toThrow(GoogleError);
});

test("Rolling windows compare two exact 24-hour periods across a daylight-saving transition", () => {
  expect(
    hourlyQuery(now, 3, { country: "ind", device: "MOBILE" }),
  ).toMatchObject({
    startDate: "2026-10-29",
    endDate: "2026-11-01",
    dimensionFilterGroups: [
      {
        filters: [
          { dimension: "country", operator: "equals", expression: "ind" },
          { dimension: "device", operator: "equals", expression: "MOBILE" },
        ],
      },
    ],
  });
  expect(rolling24(readHours({ rows }), now)).toEqual({
    asOf: new Date(now).toISOString(),
    current: { hours: 3, clicks: 19, impressions: 30 },
    previous: { hours: 2, clicks: 5, impressions: 20 },
  });
});

test("Successful observations expire after five minutes and never cross projects, properties or filters", () => {
  const cached = hourCache();
  const { id } = query.property;
  const options = { country: "ind", device: "MOBILE" };
  expect(cached("a", id, options, now).hit).toBeUndefined();
  expect(cached("a", id, options, now + 1).hit).toBeUndefined();
  const result = cached("a", id, options, now).save(readHours({ rows }));
  expect(cached("a", id, options, now + 299999).hit).toEqual(result);
  expect(cached("b", id, options, now + 299999).hit).toBeUndefined();
  expect(cached("a", id + "/", options, now + 299999).hit).toBeUndefined();
  expect(cached("a", id, {}, now + 299999).hit).toBeUndefined();
  expect(
    cached("a", id, { ...options, device: "DESKTOP" }, now + 299999).hit,
  ).toBeUndefined();
  expect(cached("a", id, options, now + 300000).hit).toBeUndefined();
});
