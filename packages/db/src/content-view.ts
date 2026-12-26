import type {
  ContentDashboard,
  ContentItem,
  ResearchSignal,
} from "@repo/contracts";
import { articleRuns } from "./article-schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "./tenant";
import { matches, type ProviderScope } from "./provider-targets";
import { contentHealth, type ZeroCheck } from "./content-health";
import { contentObservations } from "./content-observations";
import { contentTiming } from "./content-timing";
import {
  compareIdeas,
  demandScore,
  preflight,
  nextPick,
} from "./content-order";
import { researchInput } from "./research-input";
import { researchRuns } from "./research-schema";
import { auditEvents } from "./workspace-schema";
import type { ContentSettings, Idea } from "./content-schema";

export function initialContent(site: string, owner: string): ContentSettings {
  return {
    site,
    owner,
    enabled: false,
    authorization: "",
    pause: null,
    resumedAt: null,
    alerts: {},
    quietDays: [],
    earliest: null,
    message: null,
    check: null,
  };
}
export function asDate(value: string | null) {
  return value ? new Date(value) : null;
}
export async function contentState(
  tx: Tx,
  scope: ProviderScope,
  actor: string,
  vault: string | undefined,
  now: Date,
  confirmed: ZeroCheck | null,
) {
  const research = await researchInput(tx, scope, actor, vault, now);
  const { site, ideas, settings, input } = research;
  const config =
    site?.content?.site === site?.url && site?.content
      ? structuredClone(site.content)
      : initialContent(site?.url ?? "", actor);
  const observations = await contentObservations(tx, scope, now);
  const alarm = contentHealth(
    observations,
    now,
    asDate(config.resumedAt),
    confirmed,
  );
  const active = ideas.find((i) => i.status === "scheduled");
  const queue = ideas.filter((i) => i.status === "approved").sort(compareIdeas);
  const checks = new Map<string, string>();
  const published = ideas.filter(
    (i) => i.status === "published" || i.status === "review",
  );
  const pages = [
    ...(input?.history.pages ?? []),
    ...observations.articles.map((a) => ({
      title: a.title,
      url: a.page,
      keywords: [],
    })),
  ];
  if (input)
    for (const row of queue) {
      const reason = preflight(row, input.profile, { ...input.history, pages });
      if (reason) checks.set(row.id, reason);
    }
  const eligible = queue.filter((i) => !checks.has(i.id));
  const selection = nextPick(
    queue,
    ideas,
    now,
    checks,
    config.check?.refused ?? 0,
  );
  const next = active ?? selection.next;
  const ordered =
    next && !active ? [next, ...eligible.filter((i) => i !== next)] : eligible;
  const timeZone = site?.timeZone || "UTC";
  const pending = published
    .filter((i) => i.status === "review")
    .map((i) => i.id);
  const waiting = pending.length
    ? await tx
        .selectDistinctOn([articleRuns.ideaId], {
          review: sql<string | null>`${articleRuns.editorial}->>'state'`,
        })
        .from(articleRuns)
        .where(
          and(
            matches(scope, articleRuns),
            eq(articleRuns.status, "completed"),
            inArray(articleRuns.ideaId, pending),
          ),
        )
        .orderBy(
          articleRuns.ideaId,
          desc(articleRuns.createdAt),
          desc(articleRuns.id),
        )
    : [];
  const timing = contentTiming(observations, {
    now,
    timeZone,
    quietDays: config.quietDays,
    articlesPerWeek: settings.articlesPerWeek,
    starts: ideas.flatMap((i) => (i.startedAt ? [i.startedAt] : [])),
    active: !!active,
    paused: !!config.pause || !!alarm,
    pendingReview:
      site?.setup?.editorial?.review === false
        ? 0
        : pending.length -
          waiting.filter(
            (r) => r.review === "approved" || r.review === "discarded",
          ).length,
    earliest: asDate(config.earliest),
    count: ordered.length,
  });
  const dates = new Map(
    ordered.map((i, n) => [i.id, timing.dates[n]?.toISOString() ?? null]),
  );
  const rest = ideas.filter((i) => i.status !== "approved");
  const displayed = [...queue, ...rest];
  const titles = [
    ...new Set([
      ...pages.flatMap((p) => (p.title ? [p.title] : [])),
      ...published.map((i) => i.title),
    ]),
  ];
  return {
    scope,
    actor,
    now,
    config,
    observations,
    alarm,
    research,
    active,
    queue,
    checks,
    first: selection.first,
    next,
    displayed,
    dates,
    timing,
    timeZone,
    titles,
  };
}
export type ContentState = Awaited<ReturnType<typeof contentState>>;
async function evidence(tx: Tx, scope: ProviderScope, ideas: Idea[]) {
  const ids = [...new Set(ideas.flatMap((i) => (i.runId ? [i.runId] : [])))];
  if (!ids.length) return new Map<string, ResearchSignal[]>();
  const rows = await tx
    .select({
      id: researchRuns.id,
      signals: sql<
        Record<string, ResearchSignal[]>
      >`(select coalesce(jsonb_object_agg(c->>'keyword', c->'signals'),'{}') from jsonb_array_elements(${researchRuns.result}->'candidates') c where jsonb_array_length(c->'signals')>0)`,
    })
    .from(researchRuns)
    .where(and(matches(scope, researchRuns), inArray(researchRuns.id, ids)));
  return new Map(
    rows.flatMap((row) =>
      Object.entries(row.signals).map(
        ([key, signals]) => [row.id + key, signals] as const,
      ),
    ),
  );
}
export async function present(
  tx: Tx,
  state: ContentState,
  canManage: boolean,
): Promise<ContentDashboard> {
  const {
    scope,
    config,
    alarm,
    research,
    queue,
    checks,
    displayed,
    dates,
    next,
    timeZone,
    timing,
  } = state;
  const { readiness, settings, site, stored } = research;
  const signals = await evidence(tx, scope, displayed);
  const tracked = new Map(research.measurements.map((m) => [m.keyword, m]));
  const items = displayed.map((row): ContentItem => {
    const {
      site: _site,
      verification: _verification,
      workspaceId: _workspace,
      projectId: _project,
      changedAt: _changed,
      ...item
    } = row;
    const measured = ["scheduled", "review", "published"].includes(item.status)
      ? tracked.get(item.keyword)
      : undefined;
    const volume = measured?.volume ?? item.volume;
    const difficulty = measured?.difficulty ?? item.difficulty;
    return {
      ...item,
      volume,
      difficulty,
      score: demandScore({ volume, difficulty }),
      createdAt: row.createdAt.toISOString(),
      startedAt: row.startedAt?.toISOString() ?? null,
      expectedAt: dates.get(row.id) ?? row.startedAt?.toISOString() ?? null,
      blocked: checks.get(row.id) ?? null,
      signals: signals.get(row.runId + row.keyword) ?? [],
    };
  });
  const events = canManage
    ? await tx
        .select({ at: auditEvents.createdAt, text: auditEvents.subject })
        .from(auditEvents)
        .where(
          and(
            matches(scope, auditEvents),
            eq(auditEvents.action, "content.update"),
          ),
        )
        .orderBy(desc(auditEvents.createdAt))
        .limit(60)
    : [];
  const activity: ContentDashboard["activity"] = events.map((e) => ({
    at: e.at.toISOString(),
    text: e.text,
    ideaId: null,
  }));
  for (const item of items)
    if (item.runId)
      activity.push({
        at: item.createdAt,
        text: "Research considered " + item.keyword,
        ideaId: item.id,
      });
  activity.sort((a, b) => b.at.localeCompare(a.at));
  const measured = items.filter(
    (row) =>
      ["approved", "scheduled", "review", "published"].includes(row.status) &&
      (row.volume ?? 0) > 0,
  );
  const pauseReason = config.pause?.reason ?? alarm?.reason ?? null;
  return {
    canManage,
    items,
    nextId: next?.id ?? null,
    activity: activity.slice(0, 60),
    counts: {
      approved: readiness.approved,
      measured: measured.length,
      monthlySearches: measured.reduce(
        (total, row) => total + (row.volume ?? 0),
        0,
      ),
      available: queue.length - checks.size,
      pending: readiness.inventory - readiness.approved,
      target: readiness.target,
      total: readiness.inventory,
      backlog: readiness.backlog,
    },
    schedule: {
      enabled: config.enabled,
      refill: settings.enabled,
      articlesPerWeek: settings.articlesPerWeek,
      quietDays: config.quietDays,
      timeZone,
      paused: !!pauseReason,
      pauseReason,
      pausedAt: config.pause?.at ?? null,
      resumedAt: config.resumedAt,
      nextCheck: site?.contentAt?.toISOString() ?? null,
      researchAt: stored?.researchAt?.toISOString() ?? null,
      stage: timing.stage,
      quota: timing.quota,
      usedThisWeek: timing.usedThisWeek,
      reason: pauseReason ?? timing.hold ?? config.message ?? timing.reason,
      nextAt: timing.nextAt?.toISOString() ?? null,
      open: timing.open.map((d) => d.toISOString()),
      blockers: canManage ? readiness.blockers : [],
      busy: !!config.check || items.some((i) => i.status === "checking"),
    },
  };
}
