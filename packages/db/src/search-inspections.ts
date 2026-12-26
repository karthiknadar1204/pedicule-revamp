import {
  googleMatch,
  type GoogleProperty,
  type GoogleInspection,
  type SearchIndex,
  type CrawlPage,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { GoogleJob, googleRunner } from "./google-runner";
import { pageKey, sitePage, day } from "./search-history";

type Runner = ReturnType<typeof googleRunner>;
type Context = {
  site: string;
  inventory: Pick<CrawlPage, "url" | "published" | "purpose">[];
  pages: string[];
  state: SearchIndex | null;
  limited: boolean;
  days: { date: string; pages: string[] | null }[] | null;
};

export function inspectionPlan(ctx: Context, property: GoogleProperty) {
  const urls = new Map<string, string>();
  for (const page of [...ctx.inventory.map((p) => p.url), ...ctx.pages]) {
    const key = pageKey(page);
    if (
      key &&
      !urls.has(key) &&
      sitePage(page, ctx.site) &&
      googleMatch(page, property)
    )
      urls.set(key, page);
  }
  const prior = (ctx.state?.pages ?? []).filter((p) =>
    urls.has(pageKey(p.page) ?? ""),
  );
  const byUrl = new Map(prior.map((p) => [pageKey(p.page), p]));
  const next = [...urls.values()]
    .filter((page) => !byUrl.get(pageKey(page))?.indexedAt)
    .sort((a, b) =>
      (byUrl.get(pageKey(a))?.checkedAt ?? "").localeCompare(
        byUrl.get(pageKey(b))?.checkedAt ?? "",
      ),
    )
    .slice(0, 10);
  return { prior, next };
}

export function inspectionResults(
  prior: SearchIndex["pages"],
  batch: GoogleInspection[],
) {
  const states = new Map(prior.map((p) => [pageKey(p.page), p]));
  for (const p of batch) {
    const key = pageKey(p.page);
    const indexedAt =
      states.get(key)?.indexedAt ??
      (p.verdict === "PASS" && !p.error ? p.checkedAt : null);
    states.set(key, { ...p, indexedAt });
  }
  const issue: SearchIndex["issue"] =
    batch.length && batch.every((p) => p.error)
      ? prior.some((p) => p.indexedAt)
        ? "lost"
        : "initial"
      : null;
  return { pages: [...states.values()], issue };
}

export function zeroCandidates(
  ctx: Pick<Context, "inventory" | "days" | "limited">,
  states: Pick<SearchIndex["pages"][number], "page" | "indexedAt">[],
  now: number,
) {
  if (ctx.limited || !ctx.days) return [];
  const indexed = new Map(states.map((p) => [pageKey(p.page), p.indexedAt]));
  const recent = ctx.inventory
    .flatMap((p) => {
      const date = indexed.get(pageKey(p.url));
      if (
        p.purpose !== "article" ||
        !p.published ||
        !Number.isFinite(Date.parse(p.published)) ||
        !date ||
        now - Date.parse(date) < 21 * day
      )
        return [];
      return [
        {
          page: p.url,
          from: date.slice(0, 10),
          published: Date.parse(p.published),
        },
      ];
    })
    .sort((a, b) => b.published - a.published)
    .slice(0, 3);
  if (
    recent.length !== 3 ||
    new Set(recent.map((p) => pageKey(p.page))).size !== 3
  )
    return [];
  for (const p of recent) {
    const days = ctx.days.filter((d) => d.date >= p.from);
    if (
      days.length < 14 ||
      days.some(
        (d) =>
          !d.pages ||
          d.pages.length >= 100 ||
          d.pages.some((page) => pageKey(page) === pageKey(p.page)),
      )
    )
      return [];
  }
  return recent.map(({ page, from }) => ({ page, from }));
}

export async function inspectionContext({ db }: Runner, job: GoogleJob) {
  const { rows } = await db.execute<{ context: Context | null }>(
    sql`select pedicule.inspection_context(${job.linkId},${job.lease}) as context`,
  );
  return rows[0]?.context;
}
export async function recordInspections(
  { db }: Runner,
  job: GoogleJob,
  result: SearchIndex,
) {
  const { rows } = await db.execute<{ ok: boolean }>(
    sql`select pedicule.record_inspections(${job.linkId},${job.lease},${JSON.stringify(result)}::jsonb) as ok`,
  );
  return rows[0]?.ok === true;
}
