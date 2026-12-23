import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  googleMatch,
  type GoogleRequest,
  type GoogleRefresh,
} from "@repo/contracts";
import {
  beginGoogle,
  GoogleError,
  inspectPage,
  withGoogleAccess,
} from "./index";
import { indexStatus, inspectionQuery } from "./inspection";
import {
  analyticsProperties,
  availableStreams,
  searchProperties,
} from "./properties";
import {
  authorized,
  failure,
  googleFailure,
  InvalidGoogleToken,
} from "./request";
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

test("a valid access token is usable offline, while missing renewal credentials require reconnection", async () => {
  const config = {
    clientId: "local-client",
    clientSecret: "local-client-secret",
  };
  const credentials: GoogleRefresh = {
    accessToken: "local-access",
    refreshToken: "local-renew",
    expiresAt: new Date(Date.now() + 300_000),
  };
  async function save(next: GoogleRefresh) {
    Object.assign(credentials, next);
  }
  const headers = (token: string) => authorized(token).auth.getRequestHeaders();
  const result = await withGoogleAccess(
    config,
    credentials,
    false,
    save,
    headers,
  );
  expect(result.get("authorization")).toBe("Bearer local-access");
  credentials.refreshToken = null;
  await expect(
    withGoogleAccess(config, credentials, true, save, headers),
  ).rejects.toThrow("reconnect");
});

test("only an explicit already-invalid token counts as a completed revocation", () => {
  expect(googleFailure(400, "invalid_token")).toBeInstanceOf(
    InvalidGoogleToken,
  );
  expect(googleFailure(400, "invalid_grant")).not.toBeInstanceOf(
    InvalidGoogleToken,
  );
  expect(googleFailure(401, "UNAUTHENTICATED")).not.toBeInstanceOf(
    InvalidGoogleToken,
  );
  expect(googleFailure(401, "invalid_client").kind).toBe("invalid");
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

test("property discovery skips stale account entries but stops on a quota or access token error", () => {
  const accepted = { status: "fulfilled", value: webStreams } as const;
  expect(
    availableStreams([
      accepted,
      { status: "rejected", reason: googleFailure(404, "NOT_FOUND") },
    ]),
  ).toEqual([webStreams]);
  expect(
    availableStreams([
      { status: "rejected", reason: googleFailure(403, "PERMISSION_DENIED") },
    ]),
  ).toEqual([]);
  expect(() =>
    availableStreams([
      accepted,
      { status: "rejected", reason: googleFailure(429, "") },
    ]),
  ).toThrow("quota");
  expect(() =>
    availableStreams([
      accepted,
      { status: "rejected", reason: googleFailure(401, "") },
    ]),
  ).toThrow("reconnect");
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
  test("daily search pairs retain each reported page, market and device across pagination", () => {
    const pairs: GoogleRequest = { ...search, report: "pairs", offset: 1000 };
    expect(searchQuery(pairs)).toMatchObject({
      dimensions: ["date", "query", "page", "country", "device"],
      aggregationType: "auto",
      dataState: "final",
      rowLimit: 1000,
      startRow: 1000,
    });
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      keys: [day, "buy pencils", siteUrl + i, "IND", "mobile"],
      clicks: 0,
      impressions: 8,
      position: 5.3,
    }));
    const batch = searchBatch(pairs, {
      rows,
      responseAggregationType: "byPage",
    });
    expect(batch.next).toBe(2000);
    expect(batch.limited).toBe(false);
    expect(batch.rows[999]).toMatchObject({
      date: day,
      key: "buy pencils",
      source: siteUrl + "999",
      country: "ind",
      device: "MOBILE",
      clicks: 0,
      impressions: 8,
      position: 5.3,
    });
    expect(
      searchBatch(pairs, { metadata: { firstIncompleteDate: day } }),
    ).toEqual({
      rows: [],
      next: null,
      limited: true,
    });
    expect(() =>
      searchBatch(pairs, { rows, responseAggregationType: "byProperty" }),
    ).toThrow(GoogleError);
    expect(() =>
      searchBatch(pairs, {
        rows: [{ ...rows[0], keys: [day, "buy pencils", siteUrl] }],
      }),
    ).toThrow(GoogleError);
  });

  test("inspection requires a page under the selected Search Console property", async () => {
    const page = siteUrl + "guide/orders";
    expect(inspectionQuery(domain!, page)).toEqual({
      siteUrl: "sc-domain:example.com",
      inspectionUrl: page,
      languageCode: "en-US",
    });
    expect(inspectionQuery(prefix!, page).siteUrl).toBe(siteUrl + "guide/");
    expect(() => inspectionQuery(prefix!, siteUrl + "orders")).toThrow(
      GoogleError,
    );
    expect(() => inspectionQuery(webStreams[0]!, page)).toThrow(GoogleError);
    for (const invalid of [
      "https://notexample.com/",
      "https://name:password@example.com/",
      "ftp://example.com/",
    ]) {
      const check = await inspectPage("", domain!, invalid);
      expect(check).toMatchObject({
        error: "invalid",
        verdict: null,
        coverage: null,
      });
    }
  });

  test("inspection distinguishes indexed pages, unknown URLs and failed checks", () => {
    const lastCrawlTime = day + "T06:00:00Z";
    expect(
      indexStatus({
        inspectionResult: {
          indexStatusResult: {
            verdict: "PASS",
            coverageState: "Submitted and indexed",
            lastCrawlTime,
          },
        },
      }),
    ).toEqual({
      verdict: "PASS",
      coverage: "Submitted and indexed",
      lastCrawledAt: lastCrawlTime,
    });
    expect(
      indexStatus({
        inspectionResult: {
          indexStatusResult: {
            verdict: "NEUTRAL",
            coverageState: "URL is unknown to Google",
          },
        },
      }),
    ).toEqual({
      verdict: "NEUTRAL",
      coverage: "URL is unknown to Google",
      lastCrawledAt: null,
    });
    expect(() => indexStatus({})).toThrow(GoogleError);
  });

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
    expect(searchBatch({ ...query, to: "2026-01-02" }, { rows }).limited).toBe(
      false,
    );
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
    const stream = {
      filter: {
        fieldName: "streamId",
        stringFilter: { matchType: "EXACT", value: "100" },
      },
    };
    const host = {
      filter: {
        fieldName: "hostName",
        stringFilter: {
          matchType: "EXACT",
          value: "shop.example.com",
          caseSensitive: false,
        },
      },
    };
    expect(sessions.dimensionFilter?.andGroup?.expressions).toEqual([
      stream,
      host,
    ]);
    expect(
      analyticsQuery({
        ...analytics,
        property: { ...analytics.property, siteUrl: null },
      }).dimensionFilter,
    ).toEqual(stream);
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
      stream,
      host,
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
