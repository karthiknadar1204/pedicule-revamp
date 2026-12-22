import { expect, test } from "bun:test";
import {
  nextDates,
  scheduleAction,
  scheduleInput,
  timing,
  volumePreview,
  type Timing,
  type VolumeRow,
} from "./schedules";

const daily: Timing = {
  cadence: "daily",
  timeZone: "America/New_York",
  time: "02:30",
  weekday: null,
};

test("schedule approval binds a quote to a set version, a spending cap and a local time", () => {
  const input = {
    quoteId: crypto.randomUUID(),
    requestKey: crypto.randomUUID(),
    setVersion: 1,
    timing: daily,
    missed: "fresh" as const,
    capMicros: 3_000,
  };
  expect(scheduleInput.parse(input)).toEqual(input);
  expect(scheduleInput.safeParse({ ...input, missed: "skip" }).success).toBe(
    true,
  );
  for (const change of [
    { capMicros: 0 },
    { capMicros: 1.1 },
    { setVersion: null },
    { requestKey: undefined },
    { missed: "replay" },
    { nextDueAt: "2026-04-01T12:00:00Z" },
  ]) {
    expect(scheduleInput.safeParse({ ...input, ...change }).success).toBe(
      false,
    );
  }
  for (const change of [
    { time: "24:00" },
    { time: "11:60" },
    { time: "7:30" },
    { timeZone: "Missing/Zone" },
    { timeZone: "+04:30" },
    { weekday: 0 },
    { cadence: "weekly" },
    { cadence: "weekly", weekday: 7 },
    { cadence: "weekly", weekday: -1 },
  ]) {
    expect(timing.safeParse({ ...daily, ...change }).success).toBe(false);
  }
  for (const action of ["pause", "resume", "cancel"] as const) {
    expect(scheduleAction.parse({ action })).toEqual({ action });
  }
  expect(scheduleAction.safeParse({ action: "run" }).success).toBe(false);
});

test("daily dates follow the local calendar and shift forward for a missing hour only once", () => {
  const start = new Date("2026-03-07T07:29:59.999Z");
  const dates = nextDates(daily, start, 3);
  expect(dates).toEqual([
    "2026-03-07T07:30:00.000Z",
    "2026-03-08T07:30:00.000Z",
    "2026-03-09T06:30:00.000Z",
  ]);
  expect(nextDates(daily, new Date(dates[0]!), 2)).toEqual(dates.slice(1));
  expect(nextDates(daily, new Date("2026-03-08T07:12:00Z"), 1)).toEqual([
    dates[1]!,
  ]);
});

test("a repeated local time runs once at its first instant, including after restart", () => {
  const weekly: Timing = {
    ...daily,
    cadence: "weekly",
    time: "01:30",
    weekday: 0,
  };
  const start = new Date("2026-10-25T05:30:00.000Z");
  expect(nextDates(weekly, start, 2)).toEqual([
    "2026-11-01T05:30:00.000Z",
    "2026-11-08T06:30:00.000Z",
  ]);
  expect(nextDates(weekly, new Date("2026-11-01T06:05Z"), 1)).toEqual([
    "2026-11-08T06:30:00.000Z",
  ]);
});

test("weekday selection uses local midnight, even when UTC is still in February", () => {
  const midnight: Timing = {
    cadence: "weekly",
    timeZone: "Asia/Kathmandu",
    weekday: 3,
    time: "00:00",
  };
  expect(nextDates(midnight, new Date("2028-02-29T18:14Z"), 2)).toEqual([
    "2028-02-29T18:15:00.000Z",
    "2028-03-07T18:15:00.000Z",
  ]);
});

test("a half-hour clock gap shifts by thirty minutes and recovers the next day", () => {
  const rule = { ...daily, timeZone: "Australia/Lord_Howe", time: "02:15" };
  expect(nextDates(rule, new Date("2026-10-02T15:45Z"), 2)).toEqual([
    "2026-10-03T15:45:00.000Z",
    "2026-10-04T15:15:00.000Z",
  ]);
});

test("a four-week volume preview combines weekly app and daily API runs per market", () => {
  const apps: VolumeRow = {
    cadence: "weekly",
    questions: 20,
    targets: 3,
    markets: 1,
    repeats: 13,
  };
  const api: VolumeRow = {
    cadence: "daily",
    questions: 20,
    targets: 1,
    markets: 1,
    repeats: 1,
  };
  const rows = [apps, api];
  expect(volumePreview([apps], 4)).toBe(3120);
  expect(volumePreview([api], 4)).toBe(560);
  expect(volumePreview(rows, 4)).toBe(3680);
  expect(
    volumePreview(
      rows.map((row) => ({ ...row, markets: 2 })),
      4,
    ),
  ).toBe(7360);
  expect(volumePreview([{ ...api, cadence: "weekly" }], 2)).toBe(40);
  expect(() => volumePreview([{ ...apps, repeats: -1 }], 1)).toThrow();
  expect(() => volumePreview(rows, 1.5)).toThrow();
  expect(() => volumePreview(rows, Number.MAX_SAFE_INTEGER)).toThrow();
});

test("custom intervals use whole local days and bounded volume", () => {
  const rule = {
    ...daily,
    cadence: "custom" as const,
    intervalDays: 14,
    time: "10:00",
    timeZone: "America/New_York",
  };
  for (const intervalDays of [undefined, 0, 91, 1.5])
    expect(timing.safeParse({ ...rule, intervalDays }).success).toBe(false);
  expect(timing.safeParse({ ...daily, intervalDays: 3 }).success).toBe(false);
  expect(nextDates(rule, new Date("2025-03-03T15:00Z"), 2)).toEqual([
    "2025-03-17T14:00:00.000Z",
    "2025-03-31T14:00:00.000Z",
  ]);
  expect(
    volumePreview(
      [{ ...rule, questions: 1, targets: 1, repeats: 1, markets: 2 }],
      4,
    ),
  ).toBe(4);
});
