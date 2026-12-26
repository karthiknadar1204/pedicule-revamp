import { contentIdeas } from "./content-schema";
import { inventoryFor } from "./content-store";
import { matchesBlockedTopic } from "./research-choices-math";
import { randomUUID } from "node:crypto";
import type {
  CurrentUser,
  ResearchDashboard,
  ResearchReport,
  ResearchRequest,
  ResearchSchedule,
} from "@repo/contracts";
import { and, eq, isNotNull, desc, sql, lte } from "drizzle-orm";
import type { Database } from "./index";
import { keywordMarkets as markets } from "./keyword-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { spendingAccess } from "./provider-access";
import { WorkspaceError, type Tx } from "./tenant";
import { day } from "./keyword-rules";
import {
  backlogShort,
  earlyResearchAllowed,
  researchEveryMs,
} from "./research-choices";
import { researchInput } from "./research-input";
import { researchRuns as runs, type ResearchRun } from "./research-schema";

type ReportRow = Pick<
  ResearchRun,
  | "request"
  | "status"
  | "step"
  | "reason"
  | "createdAt"
  | "finishedAt"
  | "checkpoints"
> & {
  market: ResearchRun["input"]["market"];
  days: number;
  discovery: ResearchReport["discovery"] | null;
  report: Omit<NonNullable<ResearchRun["result"]>, "engine"> | null;
};

function researchReport(row: ReportRow): ResearchReport {
  const {
    request,
    status,
    createdAt,
    finishedAt,
    step,
    reason,
    market,
    days,
    report,
    checkpoints,
  } = row;
  return {
    ...request,
    status,
    step,
    reason,
    createdAt: createdAt.toISOString(),
    finishedAt: finishedAt?.toISOString() ?? null,
    ...market,
    searchDays: report?.searchDays ?? days,
    searchRoom: report?.searchRoom ?? 0,
    ...(row.discovery && { discovery: row.discovery }),
    measured: report?.measured ?? 0,
    passed: report?.passed ?? 0,
    shortlist: report?.shortlist ?? [],
    deadSeeds: report?.deadSeeds ?? [],
    candidates: report?.candidates ?? [],
    receipts: Object.values(checkpoints).flatMap((c) => c.receipts),
  };
}

function reports(tx: Tx, scope: ProviderScope, runId: string | undefined) {
  return tx
    .select({
      request: runs.request,
      status: runs.status,
      createdAt: runs.createdAt,
      finishedAt: runs.finishedAt,
      step: runs.step,
      reason: runs.reason,
      checkpoints: runs.checkpoints,
      market: sql<ReportRow["market"]>`${runs.input}->'market'`,
      days: sql<number>`jsonb_array_length(${runs.input}->'history'->'search')`,
      discovery: sql<
        ReportRow["discovery"]
      >`(select case when m is not null then jsonb_build_object(
        'proposed',m#>'{modelFirst,proposed}','measured',m#>'{modelFirst,measured}',
        'seeds',(select count(*) from jsonb_array_elements(m->'receipts') receipt where receipt->>'operation'='suggestions')-coalesce((m#>>'{wider,searched}')::int,0),
        'wider',m#>'{wider,searched}','difficultyAsked',m#>'{kdRecovery,asked}',
        'difficultyRecovered',m#>'{kdRecovery,recovered}','judged',m->'judged',
        'thin',m->'thin','stopped',coalesce(m->>'widerSkipped',m#>>'{wider,stopped}')
        ) end from (select ${runs.result}#>'{engine,metrics}' as m) data)`,
      report: sql<ReportRow["report"]>`${runs.result} - 'engine'`,
    })
    .from(runs)
    .where(and(matches(scope, runs), runId ? eq(runs.id, runId) : undefined));
}

async function history(
  tx: Tx,
  scope: ProviderScope,
  selected: string | undefined,
) {
  const rows = await reports(tx, scope, undefined)
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(10);
  if (selected && !rows.some((row) => row.request.id === selected))
    rows.push(...(await reports(tx, scope, selected)));
  return rows.map(researchReport);
}

export function nextResearchCheck(
  now: Date,
  latest: Date | undefined,
  interval: number,
) {
  const eligible = latest ? +latest + interval : +now;
  const due = !latest || (eligible <= +now && now.getUTCHours() < 12);
  const next = new Date(Math.max(+now, eligible));
  next.setUTCHours(5, 30, 0, 0);
  if (due || +next < Math.max(+now, eligible)) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return { due, next };
}

export function researchService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string | undefined,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const state = (tx: Tx, now: Date) =>
    researchInput(tx, scope, actor.id, vault, now);
  const active = and(matches(scope, runs), isNotNull(runs.nextAt));
  async function dashboard(selected?: string): Promise<ResearchDashboard> {
    return access("reports.read", async (tx, role) => {
      const { readiness, settings, stored } = await state(tx, new Date());
      const canManage = role === "owner";
      return {
        canManage,
        readiness: canManage
          ? readiness
          : { ...readiness, blockers: [], comparisonBlockers: [] },
        schedule: {
          enabled: settings.enabled,
          articlesPerWeek: settings.articlesPerWeek,
          policy: settings.policy,
          nextAt: stored?.researchAt?.toISOString() ?? null,
          ...(canManage && { blockedTopics: settings.blockedTopics ?? [] }),
        },
        runs: await history(tx, scope, selected),
      };
    });
  }
  function run(
    request: ResearchRequest,
    scheduled: boolean,
    guard: ((tx: Tx) => Promise<boolean>) | null,
  ) {
    return access("spend.write", async (tx) => {
      const [prior] = await tx
        .select({ request: runs.request, owner: runs.requesterId })
        .from(runs)
        .where(and(matches(scope, runs), eq(runs.id, request.id)));
      if (prior) {
        if (
          prior.owner !== actor.id ||
          prior.request.policy !== request.policy ||
          prior.request.shadow !== request.shadow ||
          prior.request.ignoreDead !== request.ignoreDead ||
          prior.request.scheduled !== scheduled
        )
          throw new WorkspaceError(409, "REQUEST_CONFLICT");
        return;
      }
      if (guard && !(await guard(tx)))
        throw new WorkspaceError(409, "SETUP_CHANGED");
      const [busy] = await tx.select({ id: runs.id }).from(runs).where(active);
      if (busy) {
        if (scheduled) return;
        throw new WorkspaceError(409, "REQUEST_CONFLICT");
      }
      const now = new Date();
      const { input, site, stored, readiness, latest } = await state(tx, now);
      const blockers = request.shadow
        ? readiness.comparisonBlockers
        : readiness.blockers;
      if (scheduled) {
        const due = await tx
          .update(markets)
          .set({ researchAt: null })
          .where(and(matches(scope, markets), lte(markets.researchAt, now)))
          .returning({
            country: markets.country,
            language: markets.language,
            research: markets.research,
          });
        if (!due.length || site?.content?.pause) return;
        const config = stored?.research;
        if (
          !input ||
          !stored?.researchAt ||
          stored.researchAt > now ||
          !config?.enabled ||
          config.owner !== actor.id ||
          config.authorization !== input.authorization ||
          blockers.length
        ) {
          for (const row of due)
            if (row.research)
              await tx
                .update(markets)
                .set({
                  research: {
                    ...row.research,
                    enabled: false,
                    authorization: "",
                  },
                })
                .where(
                  and(
                    matches(scope, markets),
                    eq(markets.country, row.country),
                    eq(markets.language, row.language),
                  ),
                );
          return;
        }
        request = { ...request, policy: config.policy };
        const early =
          backlogShort(input.stats.total, input.articlesPerWeek) &&
          earlyResearchAllowed(input.backoff);
        const check = nextResearchCheck(
          now,
          latest,
          early ? 4 * day : researchEveryMs(input.backoff),
        );
        await tx
          .update(markets)
          .set({ researchAt: check.next })
          .where(
            and(
              matches(scope, markets),
              eq(markets.country, input.market.country),
              eq(markets.language, input.market.language),
            ),
          );
        if (!check.due) return;
      }
      if (!input || blockers.length)
        throw new WorkspaceError(409, "RESEARCH_NOT_READY");
      const [created] = await tx
        .insert(runs)
        .values({
          ...scope,
          id: request.id,
          requesterId: actor.id,
          request: { ...request, scheduled },
          input,
          status: "queued",
          createdAt: now,
          nextAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: runs.id });
      if (!created) throw new WorkspaceError(409, "REQUEST_CONFLICT");
    });
  }
  async function scheduleIn(tx: Tx, settings: ResearchSchedule) {
    const now = new Date();
    const {
      input,
      readiness,
      settings: previous,
      ideas,
      site,
      market,
    } = await state(tx, now);
    if (settings.enabled && (!input || readiness.blockers.length))
      throw new WorkspaceError(409, "RESEARCH_NOT_READY");
    const blockedTopics = [
      ...new Set(settings.blockedTopics ?? previous.blockedTopics ?? []),
    ];
    if (site && blockedTopics.length) {
      for (const idea of ideas) {
        if (idea.status !== "approved") continue;
        const hit = matchesBlockedTopic(idea.keyword, blockedTopics);
        if (!hit) continue;
        await tx
          .update(contentIdeas)
          .set({
            status: "rejected",
            reason: "Excluded topic: " + hit,
            position: null,
            changedAt: now,
          })
          .where(
            and(
              inventoryFor(scope, site.url),
              eq(contentIdeas.id, idea.id),
              eq(contentIdeas.status, "approved"),
            ),
          );
      }
    }
    const authorization = settings.enabled && input ? input.authorization : "";
    const set = {
      research: {
        ...settings,
        blockedTopics,
        owner: actor.id,
        authorization,
      },
      researchAt: settings.enabled && !site?.content?.pause ? now : null,
    };
    await tx
      .update(markets)
      .set({ research: null, researchAt: null })
      .where(and(matches(scope, markets), isNotNull(markets.research)));
    await tx
      .insert(markets)
      .values({ ...scope, ...market, ...set })
      .onConflictDoUpdate({
        target: [
          markets.workspaceId,
          markets.projectId,
          markets.country,
          markets.language,
        ],
        set,
      });
  }
  return {
    dashboard,
    scheduleIn,
    schedule: (settings: ResearchSchedule) =>
      access("spend.write", (tx) => scheduleIn(tx, settings)),
    requireOwner: () => access("spend.read", async () => undefined),
    run: (request: ResearchRequest) => run(request, false, null),
    firstRun: (id: string, guard: (tx: Tx) => Promise<boolean>) =>
      run(
        { id, policy: "default", shadow: false, ignoreDead: false },
        false,
        guard,
      ),
    due: () =>
      run(
        {
          id: randomUUID(),
          policy: "default",
          shadow: false,
          ignoreDead: false,
        },
        true,
        null,
      ),
  };
}
