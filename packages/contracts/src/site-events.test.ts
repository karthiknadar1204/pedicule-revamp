import { expect, test } from "bun:test";
import { siteBatch, type SiteBatch, type SiteEvent } from "./site-events";

const event: SiteEvent = {
  id: "access_100",
  at: "2026-06-01T01:00:00.000Z",
  path: "/pricing",
  status: 200,
  source: "GPTBot",
  kind: "crawler",
  confidence: "claimed",
};
const batch: SiteBatch = {
  hostname: "example.org",
  collection: "logs",
  events: [event],
  gaps: [],
};

test("site events exclude private request details and unscoped paths", () => {
  expect(siteBatch.parse(batch)).toEqual(batch);
  for (const fields of [
    { ip: "192.0.2.1" },
    { userAgent: "GPTBot" },
    { path: "/pricing?key=secret" },
    { path: "//other.example/" },
    { path: "/pricing#secret" },
    { path: "/user@example.org" },
    { status: 600 },
    { at: "2026-06-01" },
  ]) {
    expect(
      siteBatch.safeParse({ ...batch, events: [{ ...event, ...fields }] })
        .success,
    ).toBe(false);
  }
});

test("request rows and coverage gaps share the batch limit", () => {
  const gaps = [
    { id: "offline_1", at: event.at, count: 50, reason: "offline" },
  ];
  expect(siteBatch.safeParse({ ...batch, events: [] }).success).toBe(false);
  expect(siteBatch.safeParse({ ...batch, events: [], gaps }).success).toBe(
    true,
  );
  const events = Array.from({ length: 100 }, (_, i) => ({
    ...event,
    id: "access_" + i,
  }));
  expect(siteBatch.safeParse({ ...batch, events }).success).toBe(true);
  expect(siteBatch.safeParse({ ...batch, events, gaps }).success).toBe(false);
});
