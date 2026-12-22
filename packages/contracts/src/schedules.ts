import { z } from "zod/mini";
import { item } from "./text";
import { resourceId } from "./workspaces";

const positive = z.int().check(z.positive());
const count = z.int().check(z.nonnegative());
const date = z.iso.datetime({ offset: true });
const cadence = z.enum(["daily", "weekly", "custom"]);
const intervalDays = z.optional(positive.check(z.lte(90)));
function validInterval(rule: { cadence: string; intervalDays?: number }) {
  return (rule.cadence === "custom") === (rule.intervalDays !== undefined);
}
const missed = z.enum(["fresh", "skip"]);
const day = 86_400_000;

function clock(timeZone: string) {
  return new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

const timeZone = item(80).check(
  z.refine((zone) => {
    try {
      clock(zone);
      return !/^[+-]/.test(zone);
    } catch {
      return false;
    }
  }),
);

export const timing = z
  .strictObject({
    cadence,
    intervalDays,
    timeZone,
    time: z.string().check(z.regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)),
    weekday: z.nullable(count.check(z.lte(6))),
  })
  .check(
    z.refine((rule) => (rule.cadence === "weekly") === (rule.weekday !== null)),
    z.refine(validInterval),
  );

export const scheduleInput = z.strictObject({
  quoteId: resourceId,
  requestKey: resourceId,
  setVersion: positive,
  timing,
  missed,
  capMicros: positive,
});

export const scheduleAction = z.strictObject({
  action: z.enum(["pause", "resume", "cancel"]),
});

export const runProgress = z.object({
  planned: count,
  pending: count,
  answered: count,
  noOverview: count,
  failed: count,
  skipped: count,
  canceled: count,
  unknown: count,
  partial: z.boolean(),
  finishedAt: z.nullable(date),
  spentMicros: count,
});

export const occurrence = z.object({
  dueAt: date,
  startedAt: z.nullable(date),
  status: z.enum(["started", "late", "missed", "blocked"]),
  reason: z.nullable(z.string()),
  checkId: z.nullable(resourceId),
  progress: z.nullable(runProgress),
});
export const schedule = z.object({
  id: resourceId,
  status: z.enum(["active", "paused", "canceled"]),
  timing,
  missed,
  nextDueAt: z.nullable(date),
  capMicros: positive,
  planned: positive,
  setVersion: positive,
  targets: z.array(z.string()),
  markets: z.array(z.string()),
  repeats: positive,
  reason: z.nullable(z.string()),
  occurrences: z.array(occurrence),
});
export const schedules = z.array(schedule);

export type Timing = z.infer<typeof timing>;
export type ScheduleInput = z.infer<typeof scheduleInput>;
export type ScheduleAction = z.infer<typeof scheduleAction>;
export type RunProgress = z.infer<typeof runProgress>;
export type Occurrence = z.infer<typeof occurrence>;
export type Schedule = z.infer<typeof schedule>;

function localTime(format: Intl.DateTimeFormat, utc: number) {
  const fields = Object.fromEntries(
    format.formatToParts(utc).map(({ type, value }) => [type, Number(value)]),
  );
  return Date.UTC(
    fields.year!,
    fields.month! - 1,
    fields.day!,
    fields.hour!,
    fields.minute!,
  );
}

function instant(format: Intl.DateTimeFormat, local: number) {
  const before = local - day;
  const fromBefore = local - (localTime(format, before) - before);
  if (localTime(format, fromBefore) === local) return fromBefore;
  const after = local + day;
  const fromAfter = local - (localTime(format, after) - after);
  return localTime(format, fromAfter) === local ? fromAfter : fromBefore;
}

export function nextDates(rule: Timing, after: Date, length: number): string[] {
  const { timeZone, time, weekday } = timing.parse(rule);
  count.parse(length);
  const format = clock(timeZone);
  const start = new Date(localTime(format, after.getTime()));
  start.setUTCHours(Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0);
  const daysUntil =
    weekday === null ? 0 : (weekday - start.getUTCDay() + 7) % 7;
  const step = (rule.intervalDays ?? (weekday === null ? 1 : 7)) * day;
  const dates: string[] = [];
  let previous = after.getTime();
  let local = start.getTime() + daysUntil * day;
  while (dates.length < length) {
    const due = instant(format, local);
    local += step;
    if (due <= previous) continue;
    dates.push(new Date(due).toISOString());
    previous = due;
  }
  return dates;
}

const volumeRow = z
  .object({
    questions: count,
    targets: count,
    repeats: positive,
    markets: count,
    cadence,
    intervalDays,
  })
  .check(z.refine(validInterval));
export type VolumeRow = z.infer<typeof volumeRow>;

export function volumePreview(rows: VolumeRow[], weeks: number): number {
  positive.parse(weeks);
  let slots = 0;
  for (const row of rows) {
    const { questions, targets, repeats, markets, cadence } =
      volumeRow.parse(row);
    const runs = Math.ceil(
      (weeks * 7) / (row.intervalDays ?? (cadence === "daily" ? 1 : 7)),
    );
    slots += questions * targets * repeats * markets * runs;
  }
  return count.parse(slots);
}
