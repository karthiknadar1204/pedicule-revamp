import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { googleMatch, type GoogleRequest } from "@repo/contracts";
import { beginGoogle, GoogleError } from "./index";
import { analyticsProperties, searchProperties } from "./properties";
import { failure } from "./request";
import {
  analyticsBatch,
  analyticsQuery,
  searchBatch,
  searchQuery,
} from "./reports";

test("Google's authorization URL asks only for the chosen read scopes and binds PKCE to one attempt", async () => {
  const config = {
    clientId: "test.apps.googleusercontent.com",
    clientSecret: "not-for-browser",
    redirectUri: "http://localhost:3100/api/integrations/google/callback",
  };
  for (const service of ["search", "analytics"] as const) {
    const { url, verifier } = await beginGoogle(config, [service], "attempt");
    const { searchParams, origin } = new URL(url);
    expect(origin).toBe("https://accounts.google.com");
    expect(Object.fromEntries(searchParams)).toMatchObject({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      state: "attempt",
      access_type: "offline",
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    expect(searchParams.get("scope")?.split(" ")).toEqual([
      "openid",
      "email",
      "https://www.googleapis.com/auth/" +
        (service === "search" ? "webmasters" : "analytics") +
        ".readonly",
    ]);
    expect(searchParams.get("nonce")).toBeTruthy();
    expect(url).not.toContain(config.clientSecret);
    expect(url).not.toContain(verifier);
  }
  await expect(beginGoogle(config, [], "attempt")).rejects.toThrow(GoogleError);
});

const siteUrl = "https://shop.example.com/";
const [domain, prefix] = searchProperties([
  { siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" },
  { siteUrl: siteUrl + "guide/", permissionLevel: "siteRestrictedUser" },
  { siteUrl, permissionLevel: "siteUnverifiedUser" },
  { siteUrl: "sc-creator-profile:test", permissionLevel: "siteFullUser" },
]);
const webStreams = analyticsProperties(
  { name: "properties/123", displayName: "Retail", timeZone: "Asia/Kolkata" },
  [
    { type: "ANDROID_APP_DATA_STREAM" },
    ...[siteUrl, "https://example.com/"].map((uri, i) => ({
      type: "WEB_DATA_STREAM",
      name: "properties/123/dataStreams/" + (100 + i),
      webStreamData: { defaultUri: uri },
    })),
  ],
);

test("unverified Search Console sites and mobile streams are excluded and subdomains stay distinct", () => {
  expect(
    searchProperties([{ siteUrl, permissionLevel: "siteUnverifiedUser" }]),
  ).toEqual([]);
  expect(googleMatch(siteUrl, domain!)).toBe(true);
  expect(googleMatch("https://notexample.com", domain!)).toBe(false);
  expect(googleMatch(siteUrl, prefix!)).toBe(false);
  expect(googleMatch(siteUrl + "guide/tools", prefix!)).toBe(true);
  expect(webStreams.map((s) => s.streamId)).toEqual(["100", "101"]);
  expect(webStreams.map((s) => googleMatch(siteUrl, s))).toEqual([true, false]);
  expect(webStreams[0]).toMatchObject({
    id: "123",
    siteUrl,
    timeZone: "Asia/Kolkata",
  });
});

const day = "2026-01-01";
const search: GoogleRequest = {
  property: domain!,
  from: day,
  to: day,
  report: "totals",
  offset: 0,
};
const analytics: GoogleRequest = {
  ...search,
  property: webStreams[0]!,
  report: "sessions",
};

describe("Search Console", () => {
  test("totals, page breakdowns and top queries are distinct reports", () => {
    expect(searchQuery(search)).toMatchObject({
      dimensions: ["date"],
      aggregationType: "byProperty",
      type: "web",
      dataState: "final",
    });
    expect(searchQuery({ ...search, report: "pages" })).toMatchObject({
      dimensions: ["date", "page"],
      aggregationType: "auto",
    });
    expect(
      searchQuery({ ...search, report: "queries", offset: 1000 }),
    ).toMatchObject({ dimensions: ["date", "query"], startRow: 1000 });
    const records = searchBatch(search, {
      rows: [{ keys: [day], clicks: 8, impressions: 21, position: 3.2 }],
    });
    expect(records.rows[0]).toMatchObject({
      date: day,
      key: "",
      clicks: 8,
      impressions: 21,
      position: 3.2,
      sessions: 0,
    });
    expect(records.next).toBeNull();
    expect(() => searchQuery(analytics)).toThrow(GoogleError);
  });
  test("advances a full page by the actual raw offset and rejects records from a different window", () => {
    const query: GoogleRequest = {
      ...search,
      report: "queries",
      offset: 49_000,
    };
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      keys: [day, "tools " + i],
      clicks: 0,
      impressions: 1,
      position: 4,
    }));
    expect(searchBatch(query, { rows })).toMatchObject({
      next: 50_000,
      limited: true,
    });
    expect(searchBatch({ ...query, offset: 50_000 }, {}).next).toBeNull();
    expect(() =>
      searchBatch(search, {
        rows: [{ keys: ["2025-12-31"], clicks: 1, impressions: 1 }],
      }),
    ).toThrow(GoogleError);
  });
});

function entry(path: string, event: string | null) {
  const values = ["20260101", path, "chatgpt.com"];
  if (event) values.push(event);
  return {
    dimensionValues: values.map((value) => ({ value })),
    metricValues: (event ? ["3"] : ["8", "1.5"]).map((value) => ({ value })),
  };
}

describe("Google Analytics", () => {
  const events: GoogleRequest = { ...analytics, report: "events" };

  test("sessions and key events are scoped to one web stream and independent of event counts", () => {
    const sessions = analyticsQuery(analytics);
    expect(sessions.dimensionFilter?.filter?.stringFilter?.value).toBe("100");
    expect(sessions.metrics).toEqual([
      { name: "sessions" },
      { name: "keyEvents" },
    ]);
    expect(sessions.dimensions?.map((d) => d.name)).toEqual([
      "date",
      "landingPage",
      "sessionSource",
    ]);
    const selected = analyticsQuery(events);
    expect(selected.dimensionFilter?.andGroup?.expressions).toEqual([
      sessions.dimensionFilter!,
      {
        filter: {
          fieldName: "eventName",
          inListFilter: {
            values: ["sign_up", "purchase"],
            caseSensitive: true,
          },
        },
      },
    ]);
    expect(selected.metrics).toEqual([{ name: "eventCount" }]);
    expect(() => analyticsQuery(search)).toThrow(GoogleError);
    expect(() =>
      analyticsQuery({
        ...analytics,
        property: { ...analytics.property, streamId: null },
      }),
    ).toThrow(GoogleError);
  });
  test("tracks missing attribution and sampling and rejects changed time zones", () => {
    const data = {
      rowCount: 1,
      rows: [entry("", null)],
      metadata: { subjectToThresholding: true },
    };
    expect(analyticsBatch(analytics, data)).toMatchObject({
      next: null,
      limited: true,
      rows: [
        {
          date: day,
          key: "(not set)",
          source: "chatgpt.com",
          sessions: 8,
          keyEvents: 1.5,
          signups: 0,
          purchases: 0,
        },
      ],
    });
    expect(() =>
      analyticsBatch(analytics, {
        ...data,
        metadata: { timeZone: "America/New_York" },
      }),
    ).toThrow(GoogleError);
  });
  test("keeps signups and purchases together across a page boundary and resumes at the next raw row", () => {
    const rows = Array.from({ length: 1000 }, (_, i) =>
      entry("/" + i, "purchase"),
    );
    const separate = analyticsBatch(events, {
      rowCount: 1002,
      rows: [...rows, entry("/new", "sign_up")],
    });
    expect(separate.next).toBe(1000);
    expect(separate.rows).toHaveLength(1000);
    const combined = analyticsBatch(events, {
      rowCount: 1002,
      rows: [...rows, entry("/999", "sign_up")],
    });
    expect(combined.next).toBe(1001);
    expect(combined.rows.at(-1)).toMatchObject({
      key: "/999",
      signups: 3,
      purchases: 3,
      sessions: 0,
      keyEvents: 0,
    });
    const last = analyticsBatch(
      { ...events, offset: 1001 },
      { rowCount: 1002, rows: [entry("/new", "sign_up")] },
    );
    expect(last.rows[0]).toMatchObject({ signups: 3, purchases: 0 });
    expect(last.next).toBeNull();
  });
});

test("authentication, quotas, missing property access and temporary errors remain distinguishable", () => {
  expect(failure(400, "invalid_grant")).toBe("reconnect");
  expect(failure(403, "userRateLimitExceeded")).toBe("quota");
  expect(failure(403, "PERMISSION_DENIED")).toBe("forbidden");
  expect(failure(429, "")).toBe("quota");
  expect(failure(503, "")).toBe("retry");
  expect(failure(400, "INVALID_ARGUMENT")).toBe("invalid");
});
