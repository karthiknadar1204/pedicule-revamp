import { expect, test } from "bun:test";
import type { OrganicResult } from "@repo/contracts";
import {
  filterCandidates,
  kdRecoveryKeys,
  selectRanked,
  type FilterContext,
} from "../src/research-choices-math";
import {
  canExpandTopic,
  fillDifficulty,
  nextBackoffState,
  prioritizedSeeds,
  rankCandidates,
  snapshotShortlist,
  weaknessOf,
  widerAllowance,
  widerBatchSize,
  type Judged,
} from "../src/research-engine-policy";

const now = new Date("2026-11-30T00:00:00Z");
const day = 86_400_000;
function candidate(keyword: string, volume: number, kd: number | null): Judged {
  return {
    keyword,
    volume,
    kd,
    detectedLanguage: null,
    isAnotherLanguage: null,
    fit: 0.8,
    intent: "informational",
    evergreen: 0.9,
    pitch: 0,
  };
}

test("seed expansion prioritizes the active cluster before applying inventory limits", () => {
  const seeds = [
    "images",
    "cleaning",
    "backgrounds",
    "editing",
    "colors",
    "profiles",
    "lighting",
    "retouching",
    "studio_portraits",
  ];
  expect(prioritizedSeeds(seeds, "studio portraits", 2)).toEqual([
    "studio_portraits",
    "images",
    "cleaning",
    "backgrounds",
  ]);
  expect(prioritizedSeeds(seeds, null, 20)).toEqual(seeds.slice(0, 8));
  expect(seeds[0]).toBe("images");
});

test("recovery caps requests before filling known zeros and preserves unknown difficulty", () => {
  const ctx: FilterContext = {
    kdCeiling: 15,
    minVolume: 10,
    languageCode: "en",
    existingTexts: [],
    takenKeywords: new Set(["existing"]),
    blockedTopics: ["blocked"],
  };
  const eligible = Array.from({ length: 202 }, (_, i) =>
    candidate("topic" + i, i + 10, null),
  );
  const rows = [
    ...eligible,
    candidate("topic201", 300, 0),
    candidate("existing", 999, null),
    candidate("blocked", 999, null),
    candidate("tiny", 9, null),
    candidate("accessible", 10, 15),
    candidate("unknown", 20, null),
  ];
  const keys = kdRecoveryKeys(rows, ctx, 200);
  expect(keys.length).toBe(200);
  expect(keys.slice(0, 3)).toEqual(["topic200", "topic199", "topic198"]);
  expect(keys).not.toContain("topic201");
  const recovered = fillDifficulty(
    rows,
    new Map([
      ["topic200", 0],
      ["topic199", 16],
      ["unknown", null],
    ]),
  );
  const { kept } = filterCandidates(recovered, ctx);
  expect(kept.map((row) => row.keyword)).toEqual([
    "topic201",
    "topic200",
    "accessible",
  ]);
  expect(rows[200]?.kd).toBeNull();
});

test("wider research pauses after two empty runs and resumes with fewer billable calls", () => {
  const initial = { recent_added: [], research_backoff_until: null };
  const first = nextBackoffState(initial, 0, now);
  expect(widerAllowance(first, now)).toBe(20);
  const second = nextBackoffState(first, 0, now);
  const until = new Date(now.getTime() + 6.5 * day);
  expect(second.research_backoff_until).toBe(until.toISOString());
  const another = nextBackoffState(second, 0, new Date(now.getTime() + day));
  expect(another).toEqual(second);
  expect(widerAllowance(second, new Date(until.getTime() - 1))).toBe(0);
  expect(widerAllowance(second, until)).toBe(6);
  const resumed = nextBackoffState(second, 1, until);
  expect(resumed).toEqual({
    recent_added: [1, 0],
    research_backoff_until: null,
  });
  expect(widerAllowance(resumed, until)).toBe(20);
});

test("a wider group reserves difficulty cost until a barren market is established", () => {
  expect(widerBatchSize(8, 20, 0, false)).toBe(3);
  expect(widerBatchSize(8, 5, 0, false)).toBe(2);
  expect(widerBatchSize(1, 20, 0, false)).toBe(1);
  expect(widerBatchSize(8, 20, 220_000, false)).toBe(1);
  expect(widerBatchSize(8, 20, 220_001, false)).toBe(0);
  expect(widerBatchSize(8, 20, 249_000, false)).toBe(0);
  expect(widerBatchSize(8, 20, 249_000, true)).toBe(1);
  expect(widerBatchSize(8, 20, 250_000, true)).toBe(0);
});

test("adjacent topics require indexed articles and more difficult terms than strict survivors", () => {
  expect(canExpandTopic(4, 10, 10)).toBeFalse();
  expect(canExpandTopic(5, 9, 9)).toBeFalse();
  expect(canExpandTopic(5, 10, 11)).toBeFalse();
  expect(canExpandTopic(5, 10, 10)).toBeTrue();
});

test("the snapshot set follows judge batches before ranking or topic admission", () => {
  const first = Array.from({ length: 10 }, (_, i) =>
    candidate("early" + i, 10 + i, 1),
  );
  const later = Array.from({ length: 8 }, (_, i) =>
    candidate("late" + i, 500 * i + 100, 2),
  );
  const passed = [...first, ...later];
  expect(snapshotShortlist(passed, 249999, 30, false)).toEqual([
    ...first,
    ...later.slice(0, 2),
  ]);
  expect(snapshotShortlist(passed, 0, 30, true)).toEqual(first.slice(0, 6));
  expect(snapshotShortlist(passed, 0, 1, false)).toEqual(first.slice(0, 5));
  expect(snapshotShortlist(passed, 250000, 30, false)).toEqual([]);
  expect(snapshotShortlist(first.slice(0, 1), 0, 30, false)).toEqual([]);
});

function organic(
  position: number,
  domain: string | null,
  daysOld: number,
): OrganicResult {
  return {
    position,
    domain,
    url: null,
    title: null,
    publishedAt: new Date(now.getTime() - daysOld * day)
      .toISOString()
      .replace("T", " ")
      .replace(".000Z", " +00:00"),
  };
}

test("only page one contributes, the two year cutoff is strict and AI reduces informational value", () => {
  const results = [
    organic(1, "notreddit.com", 730),
    organic(10, "www.REDDIT.com", 731),
    organic(11, "quora.com", 731),
    organic(32, "stackoverflow.com", 900),
  ];
  expect(
    weaknessOf({ results, aiOverview: true }, "informational", now),
  ).toEqual({ score: 1, old: 1, forums: 1, aiOverview: true });
  expect(
    weaknessOf(
      { results, aiOverview: true, forumBlocks: 2 },
      "commercial",
      now,
    ),
  ).toEqual({ score: 5, old: 1, forums: 3, aiOverview: true });
  const archive = Array.from({ length: 5 }, (_, i) =>
    organic(i + 1, "news.ycombinator.com", 1000),
  );
  expect(weaknessOf({ results: archive }, null, now)).toEqual({
    score: 7,
    old: 5,
    forums: 5,
    aiOverview: false,
  });
  expect(weaknessOf({}, "informational", now)).toEqual({
    score: 0,
    old: 0,
    forums: 0,
    aiOverview: false,
  });
});

test("ranking honors an open cluster, partial snapshots and stable ties before admission", () => {
  const rows = [
    candidate("broad", 500, 2),
    candidate("low", 10, 15),
    candidate("quiet", 10, 10),
    candidate("specific", 10, 8),
    candidate("popular", 500, 1),
  ];
  const topics = new Map([
    ["broad", "landscapes"],
    ["low", "editing"],
    ["quiet", "portraits"],
    ["specific", "lighting"],
  ]);
  const evidence = new Map([
    [
      "quiet",
      weaknessOf(
        { results: [organic(1, "dev.to", 750)], forumBlocks: 1 },
        "commercial",
        now,
      ),
    ],
  ]);
  const ranked = rankCandidates(rows, topics, evidence, "editing");
  expect(ranked.map((row) => row.keyword)).toEqual([
    "low",
    "quiet",
    "broad",
    "popular",
    "specific",
  ]);
  expect(ranked[0]?.serp).toBeNull();
  expect(ranked[1]?.worth).toBe(6.5);
  expect(rows[0]?.keyword).toBe("broad");
  const decisions = selectRanked(ranked, {
    young: true,
    open: ["editing"],
    needed: 3,
    visibleNeeded: 1,
  });
  expect(decisions.map((row) => row.status)).toEqual([
    "approved",
    "pending",
    "deferred",
    "deferred",
    "deferred",
  ]);
});
