import type { ContentObservations } from "./content-observations";
import { day, earlier } from "./search-history";

type TimingInput = {
  now: Date;
  articlesPerWeek: number;
  quietDays: number[];
  timeZone: string;
  starts: Date[];
  pendingReview: number;
  active: boolean;
  paused: boolean;
  earliest: Date | null;
  count: number;
};

type Stage =
  | "no-gsc"
  | "pause"
  | "brake"
  | "ramp-1"
  | "ramp-2"
  | "awaiting-index"
  | "full";
export function contentPace(
  observations: ContentObservations,
  now: Date,
  articlesPerWeek: number,
) {
  const pace = (stage: Stage, cap: number, reason: string | null) => ({
    stage,
    quota: Math.min(articlesPerWeek, cap),
    reason,
  });
  if (articlesPerWeek <= 0)
    return { stage: "full" as const, quota: 0, reason: null };
  const since = earlier(now.toISOString().slice(0, 10), 14);
  if (!observations.history.some((h) => h.date >= since))
    return pace(
      "no-gsc",
      1,
      "One article per week until Search Console has recent data.",
    );
  const recent = observations.articles
    .filter((a) => a.managed && a.publishedAt)
    .slice(0, 40);
  const share = (days: number) => {
    const sample = recent.filter(
      (a) => Date.parse(a.publishedAt!) <= +now - days * day,
    );
    const count = sample.length;
    const rate = count ? sample.filter((a) => a.indexedAt).length / count : 0;
    return { count, rate };
  };
  for (const days of [56, 28]) {
    const { count, rate } = share(days);
    if (count < 6 || rate >= 0.4) continue;
    const evidence = `Google has indexed ${Math.round(rate * 100)}% of ${count} articles published at least ${days} days ago.`;
    if (days === 56)
      return pace(
        "pause",
        0,
        evidence +
          " Review the Pages report in Search Console before resuming.",
      );
    return pace("brake", 1, evidence + " Limited to one article per week.");
  }
  const age = (+now - +observations.createdAt) / day;
  if (age < 28)
    return pace("ramp-1", 1, "One article per week for the first four weeks.");
  if (age < 56)
    return pace("ramp-2", 2, "Up to two articles per week through week eight.");
  const mature = share(14);
  if (mature.count < 3 || mature.rate < 0.6)
    return pace(
      "awaiting-index",
      2,
      "Up to two articles per week until at least three articles are 14 days old and Google has indexed 60% of them.",
    );
  return pace("full", articlesPerWeek, null);
}

const midnight = (date: Date) => Math.floor(+date / day) * day;
function monday(date: Date) {
  return midnight(date) - ((date.getUTCDay() + 6) % 7) * day;
}

function quietWindow(days: number[], zone: string) {
  const quiet = new Set(
    days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
  );
  if (!quiet.size || quiet.size === 7) return (date: Date) => date;
  let formatter: Intl.DateTimeFormat | undefined;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      timeZone: zone.trim(),
    });
  } catch {
    formatter = undefined;
  }
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const blocked = (at: Date) =>
    quiet.has(at.getUTCDay()) ||
    (!!formatter && quiet.has(weekdays.indexOf(formatter.format(at))));
  const step = 15 * 60000;
  return (date: Date) => {
    if (!blocked(date)) return date;
    const start = Math.floor(+date / step) * step + step;
    let time = start;
    while (time < start + 8 * day && blocked(new Date(time))) time += step;
    return new Date(time);
  };
}

export function contentTiming(
  observations: ContentObservations,
  input: TimingInput,
) {
  const { now, starts, count, earliest } = input;
  const pace = contentPace(observations, now, input.articlesPerWeek);
  const { quota } = pace;
  const gap = (quota >= 4 ? 1 : 2) * day;
  const week = monday(now);
  let usedThisWeek = 0;
  let last = -Infinity;
  for (const start of starts) {
    if (+start >= week) usedThisWeek++;
    last = Math.max(last, midnight(start));
  }
  const afterQuiet = quietWindow(input.quietDays, input.timeZone);
  const quietEnds = afterQuiet(now);
  const floor = Math.max(+now, earliest ? +earliest : 0);
  const reset = week + 7 * day;
  const readyAt = Math.max(
    floor,
    last + gap,
    usedThisWeek >= quota ? reset : 0,
  );
  const projected: Date[] = [];
  if (!input.paused && quota > 0) {
    const from = new Date(floor);
    const elapsed = from.getUTCHours() * 60 + from.getUTCMinutes();
    let at = midnight(from) + (elapsed >= 340 ? day : 0);
    let remaining = quota - usedThisWeek;
    let resetAt = reset;
    let available = last + gap;
    let shifted = -Infinity;
    for (let i = 0; i < 400 && projected.length < count + 31; i++, at += day) {
      if (at >= resetAt) {
        remaining = quota;
        resetAt = monday(new Date(at)) + 7 * day;
      }
      if (remaining <= 0 || at < available) continue;
      available = at + gap;
      remaining--;
      const date = afterQuiet(new Date(Math.max(at, shifted)));
      projected.push(date);
      shifted = +date + gap;
    }
  }
  function reason() {
    if (input.paused) return "Content automation is paused.";
    if (+quietEnds > +now) return "Publishing is paused for a quiet day.";
    if (input.pendingReview >= 3)
      return `Review or discard one of the ${input.pendingReview} waiting articles.`;
    if (input.active) return "An article is already in progress.";
    if (!quota) return pace.reason ?? "No articles are scheduled.";
    if (usedThisWeek >= quota)
      return "The weekly publication limit has been reached.";
    if (last + gap > +now)
      return "The minimum interval between articles has not elapsed.";
    if (floor > +now) return "The next article is scheduled for a later date.";
    return null;
  }
  const hold = reason();
  const nextAt =
    input.paused || !quota || input.pendingReview >= 3 || input.active
      ? null
      : afterQuiet(new Date(readyAt));
  const nextAfter = hold
    ? null
    : afterQuiet(
        new Date(
          Math.max(midnight(now) + gap, usedThisWeek + 1 >= quota ? reset : 0),
        ),
      );
  return {
    ...pace,
    usedThisWeek,
    hold,
    canStart: !hold,
    nextAt,
    nextAfter,
    dates: projected.slice(0, count),
    open: projected.slice(count).filter((d) => +d < +now + 31 * day),
  };
}
