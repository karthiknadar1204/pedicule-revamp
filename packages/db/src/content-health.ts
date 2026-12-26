import type { GoogleLink } from "@repo/contracts";
import type { ContentDay, ContentObservations } from "./content-observations";
import { contentPace } from "./content-timing";
import { day, earlier } from "./search-history";
import { zeroCandidates } from "./search-inspections";

export type ZeroCheck = {
  link: GoogleLink;
  articles: { page: string; from: string }[];
};

type Cause = {
  rule: "collapse" | "low-index" | "zero-impressions";
  reason: string;
};

export function zeroCheck(
  observations: ContentObservations,
  now: Date,
  resumedAt: Date | null,
): ZeroCheck | null {
  const { link, history } = observations;
  if (!link || link.limited || link.error || !history.length) return null;
  const managed = observations.articles
    .filter((a) => a.managed)
    .slice(0, 10)
    .filter(
      (a) =>
        a.publishedAt && (!resumedAt || Date.parse(a.publishedAt) > +resumedAt),
    );
  if (managed.length < 3) return null;
  const articles = zeroCandidates(
    {
      inventory: managed.map((a) => ({
        url: a.page,
        purpose: "article",
        published: a.publishedAt,
      })),
      limited: link.limited,
      days: history,
    },
    managed,
    +now,
  );
  if (
    articles.length !== 3 ||
    articles.some((a) => !URL.parse(a.page)?.pathname.replace(/\/+$/, ""))
  )
    return null;
  return { link, articles };
}

export function searchDecline(history: ContentDay[], now: Date) {
  const settled = earlier(now.toISOString().slice(0, 10), 3);
  const daily = new Map(
    history
      .filter((d) => d.date <= settled && Date.parse(d.date) >= +now - 45 * day)
      .map((d) => [d.date, d.impressions]),
  );
  const latest = [...daily.keys()].sort().at(-1);
  if (!latest || +now - Date.parse(latest) > 10 * day) return null;
  const samples = Array.from({ length: 35 }, (_, i) =>
    daily.get(earlier(latest, i)),
  );
  const summary = (start: number, n: number) => {
    const values = samples
      .slice(start, start + n)
      .filter((x) => x !== undefined);
    return { count: values.length, total: values.reduce((t, x) => t + x, 0) };
  };
  const week = summary(0, 7);
  const prior = summary(7, 28);
  if (week.count === 7 && prior.count >= 14) {
    const monthly = (prior.total / prior.count) * 28;
    const expected = (monthly / 28) * 7;
    if (monthly >= 500 && week.total < 0.4 * expected)
      return { days: 7, actual: week.total, expected };
  }
  const fortnight = summary(0, 14);
  const previous = summary(14, 14);
  if (fortnight.count < 13 || previous.count < 10) return null;
  const expected = (previous.total / previous.count) * 14;
  if (expected >= 50 && fortnight.total <= 0.4 * expected)
    return { days: 14, actual: fortnight.total, expected };
  return null;
}

export function contentHealth(
  observations: ContentObservations,
  now: Date,
  resumedAt: Date | null,
  confirmed: ZeroCheck | null,
): Cause | null {
  if (!resumedAt || +now - +resumedAt >= 28 * day) {
    const decline = searchDecline(observations.history, now);
    if (decline) {
      const { days, actual, expected } = decline;
      const drop = Math.round((1 - actual / expected) * 100);
      return {
        rule: "collapse",
        reason: `Search Console recorded ${actual} impressions in the last ${days} settled days, ${drop}% below the expected ${Math.round(expected)}. Check Search Console before resuming.`,
      };
    }
  }
  if (confirmed) {
    const current = zeroCheck(observations, now, resumedAt);
    if (
      current &&
      current.link.id === confirmed.link.id &&
      current.link.grantId === confirmed.link.grantId &&
      current.link.property.id === confirmed.link.property.id &&
      confirmed.articles.length === current.articles.length &&
      current.articles.every(({ page, from }) =>
        confirmed.articles.some((a) => a.page === page && a.from === from),
      )
    )
      return {
        rule: "zero-impressions",
        reason:
          "Search Console confirmed no impressions for the last three articles indexed for at least 21 days. Review those articles before resuming.",
      };
  }
  const pace = contentPace(observations, now, 1);
  if (pace.stage === "pause" && pace.reason)
    return { rule: "low-index", reason: pace.reason };
  return null;
}
