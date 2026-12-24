import {
  awaitingReview,
  writingLimit,
  writingWindow,
} from "../src/writing-cadence";
import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  visibilityDecline,
  searchPause,
  zeroCandidates,
} from "../src/research-health";

const now = new Date("2026-11-20T16:00:00Z");
function ago(n: number) {
  return new Date(now.getTime() - n * 86_400_000).toISOString();
}
function timeline(count: number, impressions: (offset: number) => number) {
  return Array.from({ length: count }, (_, i) => ({
    date: ago(i + 3).slice(0, 10),
    impressions: impressions(i),
    pages: [{ page: "https://example.org/", impressions: impressions(i) }],
  }));
}
test("settled seven-day decline uses scaled previous 28 days and a strict 40% cutoff", () => {
  const days = timeline(35, (i) => (i < 7 ? 8 : 20));
  expect(visibilityDecline(days, now)).toBeNull();
  days[0]!.impressions--;
  const collapse = { length: 7, drop: 61, impressions: 55, expected: 140 };
  expect(visibilityDecline(days, now)).toEqual(collapse);
  expect(visibilityDecline(days.slice(0, 21), now)).toEqual(collapse);
  expect(visibilityDecline(days.slice(0, 20), now)).toBeNull();
  expect(visibilityDecline(days.slice(1), now)).toBeNull();
  expect(
    visibilityDecline(
      days.filter((_, i) => i !== 3),
      now,
    ),
  ).toBeNull();
  expect(
    visibilityDecline(
      [...days, { date: ago(2).slice(0, 10), impressions: 1000, pages: [] }],
      now,
    ),
  ).toEqual(collapse);
  expect(
    visibilityDecline(days, new Date(now.getTime() + 8 * 86400000)),
  ).toBeNull();
});
test("small site compares 14 days at the inclusive 40% cutoff with limited gaps", () => {
  const days = timeline(28, (i) => (i < 14 ? 2 : 5));
  expect(visibilityDecline(days, now)).toEqual({
    length: 14,
    expected: 70,
    impressions: 28,
    drop: 60,
  });
  expect(visibilityDecline(days.slice(0, 24), now)?.length).toBe(14);
  expect(visibilityDecline(days.slice(0, 23), now)).toBeNull();
  expect(
    visibilityDecline(
      days.filter((_, i) => i !== 4),
      now,
    )?.length,
  ).toBe(14);
  expect(
    visibilityDecline(
      days.filter((_, i) => i !== 4 && i !== 12),
      now,
    ),
  ).toBeNull();
  expect(
    visibilityDecline(
      timeline(28, (i) => (i < 14 ? 0 : 3)),
      now,
    ),
  ).toBeNull();
  const snapshot = { state: { resumedAt: ago(27) }, days, articles: [] };
  expect(searchPause(snapshot, [], now)).toBeNull();
  snapshot.state.resumedAt = ago(28);
  expect(searchPause(snapshot, [], now)?.rule).toBe("collapse");
  expect(
    searchPause({ ...snapshot, state: { pausedAt: ago(40) } }, [], now),
  ).toBeNull();
});
function sample() {
  const articles = Array.from({ length: 3 }, (_, i) => ({
    url: "https://example.org/posts/" + i,
    publishedAt: ago(26 + i),
    indexedAt: ago(21 + i),
    inspected: true,
  }));
  return { articles, days: timeline(35, () => 40), state: {} };
}
test("three articles need 21 indexed days, 14 observations and direct confirmation for each page", () => {
  const snapshot = sample();
  const probes = zeroCandidates(snapshot, now);
  expect(probes).toHaveLength(3);
  expect(searchPause(snapshot, [], now)).toBeNull();
  expect(searchPause(snapshot, probes.slice(0, 2), now)).toBeNull();
  expect(
    searchPause(snapshot, [probes[0]!, probes[0]!, probes[2]!], now),
  ).toBeNull();
  expect(searchPause(snapshot, probes, now)?.rule).toBe("zero-impressions");
  expect(
    zeroCandidates({ ...snapshot, state: { resumedAt: ago(28) } }, now),
  ).toEqual([]);
  expect(
    zeroCandidates({ ...snapshot, days: snapshot.days.slice(0, 13) }, now),
  ).toEqual([]);
  snapshot.articles[0]!.indexedAt = ago(20);
  expect(zeroCandidates(snapshot, now)).toEqual([]);
  snapshot.articles[0]!.indexedAt = ago(22);
  expect(searchPause(snapshot, probes, now)).toBeNull();
});
test("unavailable page reports, saturated days and one matching impression break the streak", () => {
  const snapshot = sample();
  const latest = snapshot.days[0]!;
  latest.pages = Array.from({ length: 100 }, (_, i) => ({
    page: "https://example.org/item/" + i,
    impressions: 1,
  }));
  expect(zeroCandidates(snapshot, now)).toEqual([]);
  latest.pages.pop();
  expect(zeroCandidates(snapshot, now)).toHaveLength(3);
  latest.pages[0] = {
    page: "http://www.example.org/POSTS/0/?q=test#more",
    impressions: 1,
  };
  expect(zeroCandidates(snapshot, now)).toEqual([]);
  expect(
    zeroCandidates(
      {
        ...snapshot,
        days: [{ ...latest, pages: null }, ...snapshot.days.slice(1)],
      },
      now,
    ),
  ).toEqual([]);
});
test("indexing pause requires six mature articles and recent Search Console data", () => {
  const { days } = sample();
  const articles = Array.from({ length: 6 }, (_, i) => ({
    url: "https://example.org/" + i,
    publishedAt: ago(56 + i),
    indexedAt: i < 2 ? ago(52) : null,
    inspected: true,
  }));
  const snapshot = { days, articles, state: {} };
  expect(searchPause(snapshot, [], now)?.rule).toBe("low-index");
  expect(
    searchPause({ ...snapshot, state: { resumedAt: ago(1) } }, [], now)?.rule,
  ).toBe("low-index");
  expect(searchPause({ ...snapshot, days: [] }, [], now)).toBeNull();
  expect(
    searchPause({ ...snapshot, articles: articles.slice(1) }, [], now),
  ).toBeNull();
  articles[2]!.inspected = false;
  expect(searchPause(snapshot, [], now)?.rule).toBe("low-index");
  expect(
    searchPause(
      { ...snapshot, days: days.filter((d) => d.date < ago(14).slice(0, 10)) },
      [],
      now,
    ),
  ).toBeNull();
  articles[2]!.inspected = true;
  articles[2]!.indexedAt = ago(34);
  expect(searchPause(snapshot, [], now)).toBeNull();
});

function combinations<T extends unknown[]>(
  ...axes: { [K in keyof T]: T[K][] }
) {
  return axes.reduce<unknown[][]>(
    (cases, axis) => cases.flatMap((c) => axis.map((v) => [...c, v])),
    [[]],
  ) as T[];
}

const dispatchRoot = process.env.DISPATCHSEO_ROOT;
if (dispatchRoot) {
  test("DispatchSEO's search health decisions agree across dates, coverage, page counts and indexing rates", async () => {
    const reference = await import(
      join(dispatchRoot, "src/lib/autopilot/math.ts")
    );
    const gaps = [
      [],
      [1],
      [1, 4],
      [8, 9, 10],
      [16, 17, 20, 21, 23],
      [16, 17, 20, 21, 23, 25, 27, 29, 30, 31, 32, 34, 35],
    ];
    for (const [first, weekly, base, period, missing] of combinations(
      [0, 1, 2, 3, 9, 10, 11],
      [1, 5, 7, 12, 16, 27, 32, 49, 100, 130, 145],
      [0, 1, 4, 8, 10, 17, 18, 23, 55, 100],
      [7, 14],
      gaps,
    )) {
      const days = Array.from({ length: 35 }, (_, i) => ({
        date: ago(first + i).slice(0, 10),
        impressions: i < period ? Math.round(weekly / period) : base,
        pages: [],
      })).filter((_, i) => !missing.includes(i));
      const standard = reference.gscCollapse(days, now);
      const expected = standard.collapsed
        ? standard
        : reference.smallSiteCollapse(days, now);
      const result = visibilityDecline(days, now);
      expect(Boolean(result)).toBe(expected.collapsed);
      if (result) {
        expect(result.impressions).toBe(expected.last7);
        expect(result.expected).toBe(expected.expected7);
      }
    }
    for (const [
      age,
      observed,
      pageCount,
      impressions,
      since,
      latestAge,
    ] of combinations(
      [20, 21, 22, 90],
      [7, 13, 14, 17, 19, 28, 35],
      [1, 99, 100, 250],
      [0, 1],
      [null, ago(25), ago(91)],
      [3, 13],
    )) {
      const articles = Array.from({ length: 5 }, (_, i) => ({
        url: "https://example.org/a/" + i,
        publishedAt: ago(age + i + 3),
        indexedAt: ago(age + i),
        inspected: latestAge === 3,
      }));
      const pages = Array.from({ length: pageCount }, (_, j) => ({
        page: "http://www.example.org/a/" + j + "/?u=t",
        impressions,
      }));
      const days = timeline(observed, () => 1).map((day, offset) => ({
        ...day,
        date: ago(latestAge + offset).slice(0, 10),
        pages,
        top_pages: pages,
      }));
      const expected = reference.zeroImpressionStreak(
        articles,
        days,
        now,
        since,
      );
      const probes = zeroCandidates(
        { state: since ? { resumedAt: since } : {}, days, articles },
        now,
      );
      expect(probes.length > 0).toBe(expected.triggered);
    }
    const steady = timeline(35, () => 100);
    for (const [n, age, fraction] of combinations(
      [0, 1, 2, 5, 6, 8, 10, 100],
      [2, 8, 27, 28, 29, 55, 56, 57, 120],
      [0, 0.1, 0.25, 0.39, 0.4, 0.41, 0.59, 0.6, 0.61, 1],
    )) {
      const articles = Array.from({ length: n }, (_, i) => ({
        url: "https://example.org/posts/" + i,
        publishedAt: ago(age),
        indexedAt: i < n * fraction ? ago(age - 1) : null,
        inspected: true,
      }));
      const expected = reference.rampQuota({
        planQuota: 3,
        now,
        firstStartAt: ago(120),
        gscConnected: true,
        articles,
      });
      const result = searchPause(
        { articles, days: steady, state: {} },
        [],
        now,
      );
      expect(result?.rule === "low-index").toBe(expected.stage === "pause");
      for (const age of [0, 27, 28, 55, 56, 120]) {
        const firstStartAt = ago(age);
        for (const gscConnected of [false, true]) {
          const actual = writingLimit(
            { gscConnected, articles },
            3,
            firstStartAt,
            now,
          );
          const { stage, quota } = reference.rampQuota({
            planQuota: 3,
            now,
            firstStartAt,
            gscConnected,
            articles,
          });
          expect([actual.stage, actual.quota]).toEqual([stage, quota]);
        }
      }
    }
    const decline = timeline(35, (i) => (i < 7 ? 0 : 100));
    for (const resumedAt of [
      null,
      ago(1),
      ago(20),
      ago(27),
      ago(28),
      ago(29),
      ago(56),
    ]) {
      const result = searchPause(
        { state: resumedAt ? { resumedAt } : {}, articles: [], days: decline },
        [],
        now,
      );
      expect(result === null).toBe(reference.withinResumeGrace(resumedAt, now));
    }
  });
}

test("writing cadence respects UTC week boundaries and separately enforces start spacing", () => {
  const monday = new Date("2026-12-21T00:00:00.000Z");
  const sunday = new Date("2026-12-20T23:59:59.999Z");
  expect(writingWindow(monday, 3, 0, sunday)).toEqual({
    allowed: false,
    next: new Date("2026-12-22T00:00:00.000Z"),
  });
  expect(writingWindow(monday, 4, 0, sunday)).toEqual({
    allowed: true,
    next: new Date("2026-12-22T00:00:00.000Z"),
  });
  expect(writingWindow(monday, 2, 2, null)).toEqual({
    allowed: false,
    next: new Date("2026-12-28T00:00:00.000Z"),
  });
  expect(writingWindow(monday, 0, 0, null)).toEqual({
    allowed: false,
    next: null,
  });
  const articles = Array.from({ length: 6 }, () => ({
    publishedAt: ago(28),
    indexedAt: null,
  }));
  expect(
    writingLimit({ articles, gscConnected: true }, 7, ago(70), now),
  ).toMatchObject({ stage: "brake", quota: 1 });
  expect(
    writingLimit({ articles: [], gscConnected: true }, 7, ago(56), now),
  ).toMatchObject({ stage: "awaiting-index", quota: 2 });
});

if (dispatchRoot)
  test("DispatchSEO weekly and spacing verdicts including the next available date", async () => {
    const reference = await import(
      join(dispatchRoot, "src/lib/autopilot/math.ts")
    );
    for (const [offset, quota, count, prior] of combinations(
      [0, 1, 2, 3, 4, 5, 6],
      [0, 1, 2, 3, 4, 5, 6, 7],
      [0, 1, 2, 3, 4, 5, 6, 7],
      [null, 0, 1, 2, 3, 7],
    )) {
      const at = new Date(ago(offset));
      const lastStartedAt = prior === null ? null : ago(offset + prior);
      const expected = reference.cadence({
        now: at,
        quota,
        countThisWeek: count,
        lastStartedAt,
      });
      const slot = writingWindow(
        at,
        quota,
        count,
        lastStartedAt ? new Date(lastStartedAt) : null,
      );
      expect(slot).toEqual({
        allowed: expected.write,
        next: expected.write ? expected.nextAfter : expected.nextAt,
      });
    }
  });

test("automatic writing waits once three drafts require owner review", () => {
  expect([0, 1, 2, 3, 4].map(awaitingReview)).toEqual([
    false,
    false,
    false,
    true,
    true,
  ]);
});
