import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  discovery,
  type AnalysisUpdate,
  type KeywordCountry,
  type ResearchCycle,
} from "@repo/contracts";
import type { Database } from "./index";
import type { AnalysisContext } from "./intelligence";
import { researchTopics } from "./research-topics";
import { reviewedSearches } from "./discovery";
import { planKeywords } from "./keyword-planner";
import { loadResearch, nextKeywordWork } from "./keyword-research";
import { automationKeywordSeeds, normalizeSeed } from "./keyword-seeds";
import { keywordRuns } from "./keyword-schema";
import { connections } from "./provider-schema";
import { periodOf } from "./project-usage";
import { matches, type ProviderScope } from "./provider-targets";
import {
  fill,
  getDiscovery,
  queueCapacity,
  selectEvidenceBrief,
  researchInventory,
} from "./replenish-content";
import { checkResearchHealth } from "./research-health";

import { required, setScope, WorkspaceError, type Tx } from "./tenant";

type Request = NonNullable<
  Extract<AnalysisUpdate, { op: "start" }>["research"]
>;
type State = ResearchCycle &
  Request & {
    market: KeywordCountry;
    runId: string | null;
    previousAdded: number | null;
    lastCycleAt?: string;
    lastYield?: number;
    widerBackoff?: boolean;
    reviewOnly?: boolean;
    cycleRunIds?: string[];
    preparePlan?: boolean;
    evidenceBrief?: string;
    evidenceFinished?: boolean;
    triedBriefs?: string[];
    accepted?: number;
  };
type Row = ProviderScope & { id: string; actorId: string };
type Locked = {
  context: AnalysisContext;
  state: State;
  discovery: unknown;
  authorized: boolean;
};
const day = 86400000;

export function refreshDelay(
  added: number,
  previous: number | null,
  room: number,
) {
  if (added === 0 && previous === 0) return 28 * day;
  if (room > 0 && (previous === null || added >= 2 || previous >= 2))
    return 4 * day;
  return 6.5 * day;
}

export async function keywordConnection(
  tx: Tx,
  scope: ProviderScope,
  id?: string,
) {
  const [row] = await tx
    .select({
      id: connections.id,
      version: connections.version,
      masked: connections.masked,
    })
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        id ? eq(connections.id, id) : undefined,
        eq(connections.supplier, "dataforseo"),
        eq(connections.status, "verified"),
        sql`pedicule.connection_granted(${scope.workspaceId},${scope.projectId},${connections.ownerId})`,
      ),
    )
    .orderBy(desc(connections.updatedAt), desc(connections.id))
    .limit(1);
  return row ?? null;
}

async function researchInputs(
  tx: Tx,
  scope: ProviderScope,
  country: KeywordCountry,
  proposed: readonly string[],
  review: ReturnType<typeof reviewedSearches>,
  phase: "propose" | "expand" | "pivot",
) {
  const { profile, runs, settings } = await loadResearch(
    tx,
    scope,
    country,
    automationKeywordSeeds,
  );
  const { language, domain } = profile;
  if (!domain) throw new WorkspaceError(409, "SETUP_INCOMPLETE");
  const now = Date.now();
  const plan = planKeywords({
    runs,
    language,
    proposed,
    ...review,
    seeds: profile.seeds,
    phase,
    now,
  });
  const memory = {
    measuredSeeds: plan.investigated,
    exhaustedSeeds: plan.exhausted,
    minVolume: plan.minVolume,
    difficultyCeiling: plan.maxDifficulty,
  };
  const stats = {
    measured: plan.measured.length,
    exhausted: plan.exhausted.length,
    qualified: 0,
    minVolume: plan.minVolume,
    maxDifficulty: plan.maxDifficulty,
  };
  return { plan, stats, memory, runs, settings, language, domain, now };
}
async function outstanding(
  tx: Tx,
  scope: ProviderScope,
  country: KeywordCountry,
) {
  const [active] = await tx
    .select({ status: keywordRuns.status })
    .from(keywordRuns)
    .where(
      and(
        matches(scope, keywordRuns),
        eq(keywordRuns.country, country),
        inArray(keywordRuns.status, ["queued", "running", "uncertain"]),
      ),
    )
    .limit(1);
  return active?.status;
}

export async function beginResearch(
  tx: Tx,
  ctx: AnalysisContext,
  request: Request,
) {
  if (request.savedOnly && request.mode !== "once")
    throw new WorkspaceError(409, "SETUP_INCOMPLETE");
  const key = await keywordConnection(tx, ctx, request.connectionId);
  if (!key || request.version !== key.version)
    throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  const active = await outstanding(tx, ctx, ctx.country);
  if (active)
    throw new WorkspaceError(
      409,
      active === "uncertain" ? "RESEARCH_UNCERTAIN" : "QUEUE_CHANGED",
    );
  if (request.mode === "once") {
    const busy =
      await tx.execute(sql`select 1 where exists(select from writing_grants where launch_id=${ctx.grantId} and stopped_at is null)
     or exists(select from publication_settings where launch_id=${ctx.grantId} and mode <> 'off')
     or exists(select from page_builds where launch_id=${ctx.grantId} and status in ('queued','building','publishing'))`);
    if (busy.rowCount) throw new WorkspaceError(409, "QUEUE_CHANGED");
  }
  const { memory, stats, language } = await researchInputs(
    tx,
    ctx,
    ctx.country,
    [],
    { approved: [], excluded: [] },
    "propose",
  );
  if (ctx.language.split("-")[0]?.toLowerCase() !== language)
    throw new WorkspaceError(409, "SETUP_INCOMPLETE");
  if (request.articlesPerWeek && request.mode === "continuous")
    await tx.execute(sql`update content_connections set articles_per_week=${request.articlesPerWeek}
      where workspace_id=${ctx.workspaceId} and project_id=${ctx.projectId} and launch_id=${ctx.grantId}`);
  const capacity = await queueCapacity(tx, ctx, ctx.grantId);
  const state: State = {
    ...request,
    ...stats,
    market: ctx.country,
    cycleRunIds: [],
    preparePlan: request.mode === "once" && !request.savedOnly,
    phase: "discovery",
    round: 0,
    added: 0,
    previousAdded: null,
    spentMicros: 0,
    runId: null,
    nextAt: null,

    error: null,
    assessedAt: null,
  };
  return {
    state,
    context: {
      ...ctx,
      ...memory,
      topics: researchTopics(
        ctx.topics,
        capacity,
        ctx.rating ?? null,
        [],
        "initial",
      ),
      focus: capacity.focus,
      clusters: capacity.clusters,
      indexedCount: capacity.indexed,
      proposeSeeds: !request.savedOnly && capacity.backlogRoom > 0,
      savedOnly: request.savedOnly,
      cycle: randomUUID(),
    },
  };
}

async function persist(
  tx: Tx,
  id: string,
  state: State,
  patch: Partial<AnalysisContext> | null,
) {
  const next =
    state.phase === "blocked" || state.phase === "complete"
      ? null
      : state.phase === "waiting" && state.nextAt
        ? new Date(
            Math.min(Date.parse(state.nextAt), Date.now() + day),
          ).toISOString()
        : (state.nextAt ?? new Date().toISOString());
  const { rows } = await tx.execute<{ ok: boolean }>(
    sql`select pedicule.update_keyword_cycle(${id},${JSON.stringify(state)}::jsonb,${next}::timestamptz,${patch && JSON.stringify(patch)}::jsonb) as ok`,
  );
  if (!rows[0]?.ok) throw new WorkspaceError(409, "QUEUE_CHANGED");
}
async function advance(tx: Tx, row: Row, job: Locked) {
  const { id, workspaceId, projectId, actorId } = row;
  const scope = { workspaceId, projectId };
  const { state, context } = job;
  const { grantId } = context;
  const { market: country } = state;
  const block = (error: string) =>
    persist(tx, id, { ...state, phase: "blocked", error, nextAt: null }, null);
  const health = await checkResearchHealth(tx, scope);
  if (health.pausedAt) return;
  if (!job.authorized)
    return block(
      "Website or repository access changed. Review the project connections.",
    );
  const key = await keywordConnection(tx, scope, state.connectionId);
  if (key?.version !== state.version)
    return block(
      "The original DataForSEO key is unavailable. Check Connections.",
    );
  if (state.phase === "evidence")
    return advanceEvidence(tx, id, scope, grantId, state);
  const busy = await outstanding(tx, scope, country);
  if (busy === "uncertain")
    return block("Check the outstanding DataForSEO charge before restarting.");
  if (busy)
    return persist(
      tx,
      id,
      { ...state, nextAt: new Date(Date.now() + 60000).toISOString() },
      null,
    );
  const previous = discovery.safeParse(job.discovery);
  if (!previous.success)
    return block(
      "Keyword proposals were not saved. Check the analysis requests.",
    );
  const phase =
    state.round === 0
      ? "propose"
      : state.purchaseStage === "suggestions" || state.purchaseStage === "wider"
        ? "pivot"
        : "expand";
  if (state.phase === "waiting") {
    const capacity = await queueCapacity(tx, scope, grantId);
    const last = Date.parse(state.lastCycleAt ?? previous.data.assessedAt);
    const deadline =
      last +
      refreshDelay(
        state.lastYield ?? state.added,
        state.previousAdded,
        Number(capacity.short),
      );
    const due = Date.now() >= deadline;
    const stale =
      Date.now() - Date.parse(previous.data.assessedAt) >= 6.5 * day;
    if (!due && !stale)
      return persist(
        tx,
        id,
        { ...state, nextAt: new Date(deadline).toISOString() },
        null,
      );
    if (due)
      state.widerBackoff =
        (state.lastYield ?? state.added) === 0 && state.previousAdded === 0;
    state.reviewOnly = !due;
    state.cycleRunIds = [];
    state.purchaseStage = undefined;
  }
  const { plan, memory, stats, runs, settings, domain, language, now } =
    await researchInputs(
      tx,
      scope,
      country,
      previous.data.seeds,
      reviewedSearches(context.topics, previous.data.choices),
      phase,
    );
  Object.assign(state, stats, {
    assessedAt: previous.data.assessedAt,
    nextAt: null,
  });
  if (state.phase === "measuring") {
    const run = runs.find((r) => r.id === state.runId && r.analysisId === id);
    if (!run)
      return block(
        "The saved keyword request is unavailable. Check the website and market.",
      );
    state.spentMicros += run.spentMicros;
    if (!state.cycleRunIds?.includes(run.id))
      state.cycleRunIds = [...(state.cycleRunIds ?? []), run.id];
    const unsafe = run.steps.some(
      (s) =>
        !s.receipts.length ||
        s.receipts.reduce((sum, r) => sum + r.costMicros, 0) > s.estimate ||
        s.receipts.some(
          (r) =>
            r.status === "pending" ||
            (r.status === "failed" && r.costMicros > 0) ||
            (r.code >= 40100 && r.code < 40300),
        ),
    );
    if (
      unsafe ||
      (!run.steps.some((s) =>
        s.receipts.some((r) => r.status === "complete"),
      ) &&
        !run.steps.every(
          (s) => s.operation === "difficulty" || s.operation === "snapshot",
        ))
    )
      return block(
        "Check the DataForSEO charges and task results before restarting research.",
      );
  }
  if (state.phase === "waiting" || state.phase === "measuring") {
    const inputs = await getDiscovery(tx, scope);
    if (inputs.country !== country)
      return block(
        "The active market changed. Restart research for the new market.",
      );
    const site = required(
      (
        await tx.execute<{
          company: string;
          description: string;
          language: string;
        }>(
          sql`select company,description,language from site_profiles where workspace_id=${workspaceId} and project_id=${projectId}`,
        )
      ).rows[0],
    );
    if (site.language !== context.language)
      return block("The site language changed. Restart research.");
    if (state.phase === "waiting") {
      Object.assign(state, {
        previousAdded: state.reviewOnly
          ? state.previousAdded
          : (state.lastYield ?? state.added),
        round: 0,
        added: 0,

        phase: "discovery",
        runId: null,
      });
    } else state.phase = "evaluating";
    const inventory = await queueCapacity(tx, scope, grantId);
    return persist(tx, id, state, {
      ...memory,
      focus: inventory.focus,
      clusters: inventory.clusters,
      indexedCount: inventory.indexed,
      purchaseStage: state.purchaseStage,
      proposeSeeds:
        !state.reviewOnly &&
        inventory.backlogRoom > 0 &&
        (state.round === 0 || state.purchaseStage === "suggestions"),
      cycle: randomUUID(),
      topics: researchTopics(
        inputs.topics,
        inventory,
        inputs.rating,
        state.round === 0 ? [] : previous.data.choices.map((c) => c.id),
        state.purchaseStage ?? "initial",
      ),
      pages: inputs.pages,
      company: site.company,
      description: site.description,
    });
  }
  const inventory = await researchInventory(tx, scope, grantId);
  Object.assign(state, {
    qualified: inventory.qualified.length,
    qualifiedKeywords: inventory.qualified,
    minVolume: inventory.minVolume,
    maxDifficulty: inventory.maxDifficulty,
  });
  if (!state.savedOnly && !state.reviewOnly) {
    const work = nextKeywordWork({
      runs,
      language,
      domain,
      now,
      plan,
      cycleRunIds: state.cycleRunIds ?? [],
      shortlist: inventory.shortlist,
      room: inventory.researchRoom,
      focus: inventory.focus,
      widerBackoff: state.widerBackoff,
      needed: inventory.backlogRoom,
    });
    if (work.stage !== "done" && work.tasks > 0) {
      const runId = randomUUID();
      const groups = previous.data.seedGroups;
      for (const step of work.steps) {
        if (!groups || step.operation !== "overview") continue;
        const pairs = step.keywords.map(normalizeSeed).flatMap((word) => {
          const group = groups[word];
          return typeof group === "string" && group ? [[word, group]] : [];
        });
        if (pairs.length) step.seedGroups = Object.fromEntries(pairs);
      }
      await tx.insert(keywordRuns).values({
        ...scope,
        id: runId,
        analysisId: id,
        actorId,
        connectionId: key.id,
        version: key.version,
        domain,
        country,
        settings,
        steps: work.steps,
        period: periodOf(new Date(now)),
        reservedMicros: work.estimateMicros,
        reservedUnits: work.tasks,
      });
      return persist(
        tx,
        id,
        {
          ...state,
          phase: "measuring",
          round: state.round + 1,
          runId,
          purchaseStage: work.stage,
          cycleRunIds: [...(state.cycleRunIds ?? []), runId],
        },
        null,
      );
    }
  }
  state.added = await fill(tx, scope, grantId, actorId);
  const after = await queueCapacity(tx, scope, grantId);
  state.backlogCount = after.backlogCount;
  state.accepted = inventory.approved;
  state.reserveAdded = Math.max(0, after.backlogCount - inventory.backlogCount);
  if (state.preparePlan) return advanceEvidence(tx, id, scope, grantId, state);
  state.phase = state.mode === "once" ? "complete" : "waiting";
  if (state.phase === "waiting") {
    if (!state.reviewOnly || inventory.approved > 0) {
      state.lastCycleAt = new Date(now).toISOString();
      state.lastYield = inventory.approved;
    }
    state.nextAt = new Date(
      Date.parse(state.lastCycleAt ?? new Date(now).toISOString()) +
        refreshDelay(
          state.lastYield ?? state.added,
          state.previousAdded,
          Number(after.short),
        ),
    ).toISOString();
  }
  return persist(tx, id, state, null);
}

async function advanceEvidence(
  tx: Tx,
  id: string,
  scope: ProviderScope,
  grantId: string,
  state: State,
) {
  const finish = (status: State["planStatus"]) =>
    persist(
      tx,
      id,
      { ...state, planStatus: status, phase: "complete", nextAt: null },
      null,
    );
  if (state.evidenceBrief) {
    if (!state.evidenceFinished)
      return persist(
        tx,
        id,
        {
          ...state,
          phase: "blocked",
          nextAt: null,
          error:
            "The research job did not finish. Check the request history and retry.",
        },
        null,
      );
    const [sheet] = (
      await tx.execute<{
        ready: boolean;
        interrupted: boolean;
        facts: number;
        sources: number;
        reason: string | null;
      }>(sql`
      select r.sheet->>'status'='ready' and jsonb_typeof(r.sheet#>'{details,plan}')='object'
        and (r.sheet->>'expiresAt')::timestamptz>now() as ready, r.sheet->>'interrupted'='true' as interrupted,
        jsonb_array_length(r.sheet->'facts') as facts,
        (select count(distinct f->>'url')::int from jsonb_array_elements(r.sheet->'facts') f) as sources,
        r.sheet#>>'{reasons,0}' as reason
      from brief_research r join content_briefs b on b.id=r.brief_id
      where b.grant_id=${grantId} and r.brief_id=${state.evidenceBrief}`)
    ).rows;
    state.plannedFacts = sheet?.facts ?? 0;
    state.plannedSources = sheet?.sources ?? 0;
    if (sheet?.ready) return finish("ready");
    state.planReason = sheet?.reason ?? "The plan needs additional evidence.";
    if (!sheet || sheet.interrupted)
      return persist(
        tx,
        id,
        { ...state, phase: "blocked", nextAt: null, error: state.planReason },
        null,
      );
  }
  const tried = state.triedBriefs ?? [];
  const briefId =
    tried.length >= 3
      ? null
      : await selectEvidenceBrief(tx, scope, grantId, tried);
  if (!briefId) return finish(tried.length ? "insufficient" : "empty");
  const [row] = (
    await tx.execute<{
      title: string;
    }>(sql`select data#>>'{topic,title}' title from content_briefs
     where grant_id=${grantId} and id=${briefId}`)
  ).rows;
  return persist(
    tx,
    id,
    {
      ...state,
      phase: "evidence",
      planStatus: "researching",
      planTitle: required(row).title,
      plannedFacts: undefined,
      plannedSources: undefined,
      planReason: undefined,
      evidenceBrief: briefId,
      evidenceFinished: false,
      triedBriefs: [...tried, briefId],
      nextAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    },
    null,
  );
}

export async function dispatchKeywordCycles(database: Database) {
  const { rows } = await database.db.execute<Row>(
    sql`select id,workspace_id as "workspaceId",project_id as "projectId",actor_id as "actorId" from pedicule.due_keyword_cycles()`,
  );
  const results = await Promise.allSettled(
    rows.map((row) =>
      database.db.transaction(async (tx) => {
        const lock = await tx.execute(
          sql`select 1 where pg_try_advisory_xact_lock(hashtextextended(${row.workspaceId}::text,0))`,
        );
        if (!lock.rowCount) return;
        await setScope(tx, row.actorId, row.workspaceId, row.projectId, "");
        const job = (
          await tx.execute<{ job: Locked | null }>(
            sql`select pedicule.lock_keyword_cycle(${row.id}) as job`,
          )
        ).rows[0]?.job;
        if (job) await advance(tx, row, job);
      }),
    ),
  );
  const failure = results.find((r) => r.status === "rejected");
  if (failure) throw failure.reason;
}
