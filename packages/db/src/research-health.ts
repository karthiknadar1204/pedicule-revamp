import { lowIndexReason } from "./writing-cadence";
import { sql } from "drizzle-orm";
import type { ProviderScope } from "./provider-targets";
import { type Tx, WorkspaceError } from "./tenant";

const day = 86_400_000;
const grace = 28 * day;
type Rule = "collapse" | "zero-impressions" | "low-index";
type Pause = { rule: Rule; reason: string };
export type ResearchHealth = {
  pausedAt?: string;
  rule?: Rule;
  reason?: string;
  resumedAt?: string;
  announced?: Partial<Record<Rule, string>>;
};

type Observation = {
  date: string;
  impressions: number;
  pages: { page: string; impressions: number }[] | null;
};
type Article = {
  url: string;
  publishedAt: string;
  indexedAt: string | null;
  inspected: boolean;
};
type Snapshot = {
  link: string;
  state: ResearchHealth;
  days: Observation[];
  articles: Article[];
};
export type Confirmation = { page: string; from: string };

function date(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

function settled(days: Observation[], now: Date) {
  const cutoff = date(now.getTime() - 3 * day);
  const observations = new Map(
    days
      .filter(
        (d) =>
          d.date <= cutoff &&
          Number.isSafeInteger(d.impressions) &&
          d.impressions >= 0,
      )
      .map((d) => [d.date, d.impressions]),
  );
  const latest = [...observations.keys()].sort().at(-1);
  if (!latest) return null;
  const anchor = Date.parse(latest);
  if (!Number.isFinite(anchor) || now.getTime() - anchor > 10 * day)
    return null;
  return Array.from({ length: 35 }, (_, offset) =>
    observations.get(date(anchor - offset * day)),
  );
}

function total(counts: (number | undefined)[]) {
  const observed = counts.filter((value) => value !== undefined);
  return { count: observed.length, sum: observed.reduce((a, b) => a + b, 0) };
}

export function visibilityDecline(days: Observation[], now: Date) {
  const series = settled(days, now);
  if (!series) return null;
  for (const length of [7, 14]) {
    const week = length === 7;
    const current = total(series.slice(0, length));
    const prior = total(series.slice(length, week ? 35 : 28));
    if (current.count < (week ? 7 : 13) || prior.count < (week ? 14 : 10))
      continue;
    const baseline = (prior.sum / prior.count) * (week ? 28 : 14);
    if (baseline < (week ? 500 : 50)) continue;
    const expected = week ? baseline / 4 : baseline;
    if (week ? current.sum >= expected * 0.4 : current.sum > expected * 0.4)
      continue;
    return {
      length,
      impressions: current.sum,
      expected: Math.round(expected),
      drop: Math.round(100 * (1 - current.sum / expected)),
    };
  }
  return null;
}

function pageKey(url: string) {
  return url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:www\.)?/, "")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "");
}

export function zeroCandidates(
  { state, articles, days }: Pick<Snapshot, "state" | "articles" | "days">,
  now: Date,
): Confirmation[] {
  if (state.pausedAt || !settled(days, now)) return [];
  const after = state.resumedAt ? Date.parse(state.resumedAt) : 0;
  const recent = articles
    .filter((a) => Date.parse(a.publishedAt) > after)
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .slice(0, 10)
    .filter(
      (a) => a.indexedAt && now.getTime() - Date.parse(a.indexedAt) >= 21 * day,
    )
    .slice(0, 3);
  if (new Set(recent.map((a) => pageKey(a.url))).size !== 3) return [];
  const candidates: Confirmation[] = [];
  for (const a of recent) {
    const url = URL.parse(a.url);
    if (!a.inspected || !a.indexedAt || !url?.pathname.replace(/\/+$/, ""))
      return [];
    const from = date(Date.parse(a.indexedAt));
    const seen = days.filter((d) => d.date >= from);
    if (new Set(seen.map((d) => d.date)).size < 14) return [];
    const key = pageKey(a.url);
    for (const { pages } of seen) {
      if (
        !pages ||
        pages.length >= 100 ||
        pages.some((p) => pageKey(p.page) === key && p.impressions !== 0)
      )
        return [];
    }
    candidates.push({ page: a.url, from });
  }
  return candidates;
}

export function searchPause(
  snapshot: Pick<Snapshot, "state" | "articles" | "days">,
  confirmed: Confirmation[],
  now: Date,
): Pause | null {
  const { state, articles, days } = snapshot;
  if (state.pausedAt) return null;
  const recentlyResumed =
    state.resumedAt && now.getTime() - Date.parse(state.resumedAt) < grace;
  const collapse = !recentlyResumed && visibilityDecline(days, now);
  if (collapse)
    return {
      rule: "collapse",
      reason: `Search Console impressions fell ${collapse.drop}% over ${collapse.length} settled days, with ${collapse.impressions} impressions against ${collapse.expected} expected. Check Search Console before resuming.`,
    };
  if (confirmed.length === 3) {
    const candidates = zeroCandidates(snapshot, now);
    if (
      candidates.length === 3 &&
      candidates.every((c) =>
        confirmed.some(
          (proof) => proof.page === c.page && proof.from === c.from,
        ),
      )
    ) {
      return {
        rule: "zero-impressions",
        reason:
          "Search Console confirmed zero impressions on three consecutive articles indexed for at least 21 days. Review these pages before resuming.",
      };
    }
  }
  const since = date(now.getTime() - 14 * day);
  const recent = days.some((d) => d.date >= since);
  const reason = recent && lowIndexReason(articles, now);
  return reason ? { rule: "low-index", reason } : null;
}

export async function currentResearchHealth(
  tx: Tx,
  { workspaceId: w, projectId: p }: ProviderScope,
): Promise<ResearchHealth> {
  const { rows } = await tx.execute<{ state: ResearchHealth }>(
    sql`select search_health state from content_connections where workspace_id=${w} and project_id=${p}`,
  );
  return rows[0]?.state ?? {};
}

export async function indexedArticleCount(
  tx: Tx,
  { workspaceId: w, projectId: p }: ProviderScope,
) {
  const { rows } = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from pedicule.indexed_articles(${w},${p}) where indexed is not null`,
  );
  return rows[0]?.n ?? 0;
}

export async function resumeResearch(
  tx: Tx,
  { workspaceId: w, projectId: p }: ProviderScope,
): Promise<ResearchHealth> {
  const { rows } = await tx.execute<{ state: ResearchHealth | null }>(
    sql`select pedicule.resume_research(${w},${p}) as state`,
  );
  if (!rows[0]?.state) throw new WorkspaceError(403, "FORBIDDEN");
  return rows[0].state;
}

async function readSnapshot(
  tx: Pick<Tx, "execute">,
  scope: ProviderScope | null,
  link: string | null,
  lease: string | null,
) {
  const { rows } = await tx.execute<{ snapshot: Snapshot | null }>(
    sql`select pedicule.research_health(${scope?.workspaceId ?? null},${scope?.projectId ?? null},${link},${lease}) as snapshot`,
  );
  const snapshot = rows[0]?.snapshot;
  if (!snapshot) return null;
  snapshot.articles = snapshot.articles
    .sort(
      (a, b) =>
        Date.parse(b.publishedAt) - Date.parse(a.publishedAt) ||
        a.url.localeCompare(b.url),
    )
    .slice(0, 40);
  return snapshot;
}

async function enforce(tx: Tx, snapshot: Snapshot, confirmed: Confirmation[]) {
  const pause = searchPause(snapshot, confirmed, new Date());
  if (!pause) return snapshot.state;
  const { rows } = await tx.execute<{ state: ResearchHealth | null }>(
    sql`select pedicule.pause_research(${snapshot.link},${snapshot.state.resumedAt ?? null},${pause.rule},${pause.reason}) as state`,
  );
  return rows[0]?.state ?? snapshot.state;
}

export async function checkResearchHealth(
  tx: Tx,
  scope: ProviderScope,
): Promise<ResearchHealth> {
  const current = await currentResearchHealth(tx, scope);
  if (current.pausedAt) return current;
  const snapshot = await readSnapshot(tx, scope, null, null);
  return snapshot ? enforce(tx, snapshot, []) : current;
}

export async function articleProbes(
  db: Pick<Tx, "execute">,
  link: string,
  lease: string,
) {
  const snapshot = await readSnapshot(db, null, link, lease);
  return snapshot ? zeroCandidates(snapshot, new Date()) : [];
}

export async function checkImportedHealth(
  tx: Tx,
  link: string,
  confirmed: Confirmation[],
) {
  const snapshot = await readSnapshot(tx, null, link, null);
  if (snapshot) await enforce(tx, snapshot, confirmed);
}
