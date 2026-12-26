import { expect, test } from "bun:test";
import {
  bestRank,
  difficultyBand,
  domainDifficulty,
  firstPage,
  keywordLanguage,
  keywordReadiness,
  normalizeKeywords,
  rankDue,
  type OrganicResult,
} from "./keyword-provider";

test("market validation and initial account readiness do not silently substitute another market", () => {
  expect(keywordLanguage("DE", "en")).toBe("en");
  expect(keywordLanguage("IL", "en")).toBe("en");
  expect(keywordLanguage("IL", "ar")).toBeNull();
  expect(keywordLanguage("CA", "fr")).toBe("fr");
  expect(keywordLanguage("IN", "hi")).toBe("hi");
  expect(keywordLanguage("IN", "fr")).toBeNull();
  expect(keywordLanguage("FR", null)).toBe("fr");
  expect(keywordReadiness(false, null)).toBe("unavailable");
  expect(keywordReadiness(false, 0.009)).toBe("balance");
  expect(keywordReadiness(false, 0.01)).toBe("ready");
  expect(keywordReadiness(true, null)).toBe("ready");
});

test("Labs normalization preserves valid unique terms before charging", () => {
  expect(
    normalizeKeywords([
      "  TWO  Words ",
      "two words",
      "x".repeat(81),
      "a ".repeat(11),
      "",
      "photo",
    ]),
  ).toEqual(["two words", "photo"]);
});

test("the measured difficulty ceiling includes equality while dashboard bands use strict boundaries", () => {
  for (const [rating, ceiling] of [
    [null, 10],
    [9, 10],
    [10, 15],
    [20, 25],
    [35, 35],
  ] as const) {
    expect(domainDifficulty(rating)).toBe(ceiling);
    expect(difficultyBand(rating, ceiling - 1)).toBe("easy");
    expect(difficultyBand(rating, ceiling)).toBe("stretch");
    expect(difficultyBand(rating, ceiling + 10)).toBe("hard");
    expect(difficultyBand(rating, null)).toBe("unknown");
  }
});

test("first-page counting uses absolute positions, including for competitor subdomains", () => {
  const row = (domain: string, position: number): OrganicResult => ({
    position,
    domain,
    url: "https://" + domain,
    title: null,
    publishedAt: null,
  });
  const results = [
    row("notexample.org", 1),
    row("gallery.example.org", 11),
    row("www.example.org", 10),
    row("docs.rival.org", 32),
  ];
  expect(bestRank(results, "example.org")?.position).toBe(10);
  expect(bestRank(results, "www.rival.org")?.position).toBe(32);
  expect(bestRank(results, "media.example.org")).toBeNull();
  expect([4, 10, 11, 32, null].filter(firstPage)).toEqual([4, 10]);
});

test("daily discovery and active checks use an eight-day window", () => {
  const at = new Date("2026-12-08T01:00:00.000Z");
  const last = "2026-11-30T01:00:00.000Z";
  const state = {
    id: "a1",
    keyword: "shoes",
    lastPosition: 30,
    lastCheckedAt: last,
    lastSeenAt: last,
    createdAt: last,
    lastDeepAt: last,
  };
  expect(rankDue(state, at)).toBe(30);
  expect(rankDue({ ...state, lastPosition: 31 }, at)).toBeNull();
  expect(rankDue({ ...state, lastPosition: null }, at)).toBeNull();
  expect(rankDue({ ...state, lastCheckedAt: at.toISOString() }, at)).toBeNull();
  expect(rankDue({ ...state, lastCheckedAt: null }, at)).toBe(100);
  expect(rankDue(state, new Date(at.getTime() + 1))).toBe(100);
});

test("five weekly sweeps rotate all four dormant groups and retain recently observed ranks", () => {
  const week = 7 * 86400000;
  const first = Date.parse("2026-12-07T01:00:00.000Z");
  const slots: string[] = [];
  for (let index = 0; index < 5; index++) {
    const at = new Date(first + index * week);
    const last = new Date(at.getTime() - week).toISOString();
    const state = {
      id: "ab",
      keyword: "camera",
      lastPosition: null,
      lastCheckedAt: last,
      lastSeenAt: null,
      createdAt: last,
      lastDeepAt: last,
    };
    expect(rankDue({ ...state, lastPosition: 50, lastSeenAt: last }, at)).toBe(
      100,
    );
    expect(rankDue({ ...state, lastPosition: 4, lastSeenAt: last }, at)).toBe(
      100,
    );
    expect(rankDue({ ...state, lastCheckedAt: null }, at)).toBe(100);
    const eligible = ["00", "01", "02", "03"].filter(
      (id) => rankDue({ ...state, id }, at) === 100,
    );
    expect(eligible).toHaveLength(1);
    slots.push(eligible[0]!);
  }
  expect(new Set(slots).size).toBe(4);
  expect(slots[0]).toBe(slots[4]);
});
