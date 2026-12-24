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
import { planKeywords } from "./keyword-planner";
import { loadResearch, researchPlan } from "./keyword-research";
import { automationKeywordSeeds } from "./keyword-seeds";
import { keywordRuns } from "./keyword-schema";
import { connections } from "./provider-schema";
import { periodOf } from "./project-usage";
import { matches, type ProviderScope } from "./provider-targets";
import { fill, getDiscovery } from "./replenish-content";
import { opportunityData } from "./opportunities";
import { briefProgress, progress } from "./queue-progress";
import { required, setScope, WorkspaceError, type Tx } from "./tenant";

type Request = NonNullable<
  Extract<AnalysisUpdate, { op: "start" }>["research"]
>;
type State = ResearchCycle &
  Request & {
    market: KeywordCountry;
    runId: string | null;
    previousAdded: number | null;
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
  if (room > 0 && (added >= 2 || (previous ?? 0) >= 2)) return 4 * day;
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
    seeds: profile.seeds,
    phase,
    now,
  });
  const memory = {
    measuredSeeds: plan.measured,
    exhaustedSeeds: plan.exhausted,
    minVolume: plan.minVolume,
    difficultyCeiling: plan.maxDifficulty,
  };
  const stats = {
    measured: plan.measured.length,
    exhausted: plan.exhausted.length,
    qualified: plan.qualified.length,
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
    "propose",
  );
  if (ctx.language.split("-")[0]?.toLowerCase() !== language)
    throw new WorkspaceError(409, "SETUP_INCOMPLETE");
  const state: State = {
    ...request,
    ...stats,
    market: ctx.country,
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
  return { state, context: { ...ctx, ...memory, cycle: randomUUID() } };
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
      : (state.nextAt ?? new Date().toISOString());
  const { rows } = await tx.execute<{ ok: boolean }>(
    sql`select pedicule.update_keyword_cycle(${id},${JSON.stringify(state)}::jsonb,${next}::timestamptz,${patch && JSON.stringify(patch)}::jsonb) as ok`,
  );
  if (!rows[0]?.ok) throw new WorkspaceError(409, "QUEUE_CHANGED");
}
async function capacity(tx: Tx, grantId: string) {
  const { rows } = await tx.execute<{
    topic: string;
    phase: string | null;
    title: string;
  }>(
    sql`select b.topic_id as topic,${progress} as phase,b.data#>>'{topic,title}' as title ${briefProgress} where b.grant_id=${grantId}`,
  );
  const occupied = rows.filter(
    (row) =>
      row.phase &&
      ["queued", "researching", "planned", "writing"].includes(row.phase),
  );
  return {
    room: Math.max(0, 6 - occupied.length),
    existing: new Set(
      rows.flatMap((row) => [row.topic, row.title.toLowerCase().trim()]),
    ),
  };
}

async function advance(tx: Tx, row: Row, job: Locked) {
  const { id, workspaceId, projectId, actorId } = row;
  const scope = { workspaceId, projectId };
  const { state, context } = job;
  const { grantId } = context;
  const { market: country } = state;
  const block = (error: string) =>
    persist(tx, id, { ...state, phase: "blocked", error, nextAt: null }, null);
  if (!job.authorized)
    return block(
      "Website or repository access changed. Review the project connections.",
    );
  const key = await keywordConnection(tx, scope, state.connectionId);
  if (key?.version !== state.version)
    return block(
      "The original DataForSEO key is unavailable. Check Connections.",
    );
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
    state.round === 0 ? "propose" : state.round === 1 ? "expand" : "pivot";
  const { plan, memory, stats, runs, settings, domain, language, now } =
    await researchInputs(tx, scope, country, previous.data.seeds, phase);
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
      !run.steps.some((s) => s.receipts.some((r) => r.status === "complete"))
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
        previousAdded: state.added,
        round: 0,
        added: 0,

        phase: "discovery",
        runId: null,
      });
    } else state.phase = "evaluating";
    return persist(tx, id, state, {
      ...memory,
      cycle: randomUUID(),
      topics: inputs.topics,
      pages: inputs.pages,
      company: site.company,
      description: site.description,
    });
  }
  const { room, existing } = await capacity(tx, grantId);
  let enough = room === 0;
  if (!enough) {
    const { report } = await opportunityData(tx, { ...scope, country });
    const viable = report.topics.filter(
      (t) =>
        !existing.has(t.id) &&
        !existing.has(t.title.toLowerCase().trim()) &&
        ["create", "refresh", "improve"].includes(t.action),
    );
    enough = viable.length >= room;
  }
  if (!enough && state.round < 3) {
    const work = researchPlan(
      runs,
      plan.seeds,
      language,
      domain,
      now,
      plan.expand,
    );
    if (work.tasks > 0) {
      const runId = randomUUID();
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
        { ...state, phase: "measuring", round: state.round + 1, runId },
        null,
      );
    }
  }
  state.added = await fill(tx, scope, grantId, actorId);
  state.phase = state.mode === "once" ? "complete" : "waiting";
  if (state.mode === "continuous") {
    const after = await capacity(tx, grantId);
    state.nextAt = new Date(
      now + refreshDelay(state.added, state.previousAdded, after.room),
    ).toISOString();
  }
  return persist(tx, id, state, null);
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
