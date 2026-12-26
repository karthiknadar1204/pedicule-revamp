import { researchSite } from "./research-site";
import type { ResearchResult } from "./research-schema";
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type {
  CurrentUser,
  KeywordResponse,
  KeywordMetric,
} from "@repo/contracts";
import type { Database } from "./index";
import type { ResearchModel } from "./research-choices";
import type { ResearchPurchase } from "./research-engine";
import {
  researchRuns as runs,
  type ResearchRun,
  type Checkpoint,
} from "./research-schema";
import { researchAuthorization } from "./research-input";
import { ResearchPaused } from "./research-pause";
import { modelExecution } from "./model-execution";
import { keywordService } from "./keyword-service";
import { keywordTasks as tasks, type KeywordTask } from "./keyword-schema";
import { day } from "./keyword-rules";
import { runKeywordJobs } from "./keyword-jobs";
import { inMarket, type KeywordProvider } from "./keyword-store";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { type Tx, WorkspaceError } from "./tenant";

export function requestId(runId: string, key: string) {
  const id = createHash("sha256")
    .update(runId + "." + key)
    .digest("hex");
  return [
    id.slice(0, 8),
    id.slice(8, 12),
    "5" + id.slice(13, 16),
    "8" + id.slice(17, 20),
    id.slice(20, 32),
  ].join("-");
}
const steps: Record<string, string> = {
  "judge-search": "Reviewing Search Console demand",
  domain: "Checking domain strength",
  propose: "Proposing searches",
  overview: "Measuring proposals",
  suggestions: "Exploring related searches",
  difficulty: "Recovering missing difficulty",
  snapshot: "Comparing ranking pages",
  judge: "Qualifying opportunities",
  widen: "Exploring new subjects",
};
function stage(key: string) {
  return steps[key] ?? steps[key.split("-")[0]!] ?? key;
}

export function researchProvider(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string,
  provider: KeywordProvider,
  run: ResearchRun,
) {
  const { input, checkpoints } = run;
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const models = modelExecution(database, actor, scope, vault);
  const keywords = keywordService(database, actor, scope, vault, provider);
  const started = Date.now();
  const results = new Map<string, KeywordResponse>();
  const current = and(
    matches(scope, runs),
    eq(runs.id, run.id),
    eq(runs.status, "running"),
    eq(runs.nextAt, run.nextAt!),
  );
  async function checkpoint(tx: Tx, key: string, value: Checkpoint) {
    const [saved] = await tx
      .update(runs)
      .set({
        step: stage(key),
        checkpoints: sql`${runs.checkpoints} || ${JSON.stringify({ [key]: value })}::jsonb`,
      })
      .where(current)
      .returning({ id: runs.id });
    if (!saved) throw new ResearchPaused();
    checkpoints[key] = value;
  }
  async function before(tx: Tx) {
    if (Date.now() - started > 45000) throw new ResearchPaused();
    const { site, market, stored, profile } = await researchSite(tx, scope);
    const settings = stored?.research;
    if (
      site?.url !== input.profile.url ||
      !profile ||
      market.country !== input.market.country ||
      market.language !== input.market.language ||
      (run.request.scheduled && (!settings?.enabled || site?.content?.pause)) ||
      JSON.stringify(input.profile.blockedTopics) !==
        JSON.stringify(settings?.blockedTopics ?? [])
    )
      throw new ResearchPaused("Configuration changed");
    if (
      (await researchAuthorization(tx, scope, vault)).authorization !==
      input.authorization
    )
      throw new ResearchPaused("Configuration changed");
  }
  const model: ResearchModel = async (role, task, key) => {
    const id = requestId(run.id, key);
    const row = await models.guardedRun(role, task, id, async (tx) => {
      await before(tx);
      await checkpoint(tx, key, { ids: [id], reused: [], receipts: [] });
    });
    if (row.status === "running") throw new ResearchPaused();
    if (!checkpoints[key]?.receipts.length)
      await access("spend.write", (tx) =>
        checkpoint(tx, key, {
          ids: [id],
          reused: [],
          receipts: !row.attempts.length
            ? [
                {
                  key: stage(key),
                  id,
                  status: row.status,
                  cached: false,
                  costMicros: null,
                  provider: row.plan.primary.model,
                },
              ]
            : row.attempts.map((a) => ({
                key: stage(key),
                id: a.responseId ?? id,
                status: a.failure ?? "complete",
                cached: false,
                costMicros: a.usage?.costMicros ?? null,
                provider: a.actualModel ?? a.route.model,
              })),
        }),
      );
    const answer = row.attempts.at(-1);
    if (!answer || row.status === "uncertain")
      throw new Error("Unconfirmed model result");
    return answer;
  };
  async function difficultyHits(terms: string[]) {
    const requested = new Set(terms);
    const hits = new Set<string>();
    const rows = await access("spend.read", (tx) =>
      tx
        .select({ id: tasks.id, request: tasks.input })
        .from(tasks)
        .where(
          and(
            inMarket(scope, input.market, input.profile.domain),
            eq(tasks.status, "complete"),
            sql`${tasks.input}->>'operation'='difficulty'`,
            gte(tasks.settledAt, new Date(+run.createdAt - 30 * day)),
          ),
        )
        .orderBy(desc(tasks.settledAt)),
    );
    for (const row of rows) {
      for (const key of row.request.keywords)
        if (requested.delete(key)) hits.add(row.id);
      if (!requested.size) break;
    }
    return { reused: [...hits], missing: [...requested] };
  }
  async function reserve(
    key: string,
    request: Parameters<ResearchPurchase>[1],
  ) {
    const { reused, missing } =
      request.operation === "difficulty"
        ? await difficultyHits(request.keywords)
        : { reused: [] as string[], missing: request.keywords };
    const quote =
      missing.length || request.operation === "domain"
        ? await keywords.quote({
            ...input.market,
            ...request,
            keywords: missing,
            depth: 10,
            fresh: false,
          })
        : null;
    const ids = [...reused, ...(quote?.receiptIds ?? [])];
    if (quote?.cached) reused.push(...quote.receiptIds);
    const item = { ids, reused, receipts: [] };
    await access("spend.write", async (tx) => {
      await before(tx);
      if (quote) await keywords.queueResearch(tx, quote);
      await checkpoint(tx, key, item);
    });
    return item;
  }
  const purchase: ResearchPurchase = async (key, request) => {
    let saved = checkpoints[key];
    try {
      saved ??= await reserve(key, request);
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      const failure: Checkpoint = {
        ids: [],
        reused: [],
        receipts: [
          {
            key: stage(key),
            id: requestId(run.id, key),
            status: error.code,
            cached: false,
            costMicros: 0,
            provider: "DataForSEO",
          },
        ],
      };
      await access("spend.write", (tx) => checkpoint(tx, key, failure));
      throw error;
    }
    if (!saved.ids.length) throw new Error(saved.receipts[0]?.status);
    const paid = saved.ids.find((id) => !saved.reused.includes(id));
    if (paid && !saved.receipts.length)
      await runKeywordJobs(database, vault, scope.projectId, provider, paid);
    const rows = await access("spend.read", (tx) =>
      tx
        .select()
        .from(tasks)
        .where(and(matches(scope, tasks), inArray(tasks.id, saved.ids))),
    );
    if (rows.length !== saved.ids.length)
      throw new Error("Recorded keyword receipt unavailable");
    if (rows.some((r) => r.nextAt)) throw new ResearchPaused();
    const settled = ordered(rows, saved.ids);
    const current = settled.find((r) => r.id === paid) ?? settled[0]!;
    const response: KeywordResponse = current.response
      ? { ...current.response }
      : {
          id: null,
          costMicros: 0,
          code: 0,
          status: "failed",
          failure: "unavailable",
        };
    if (request.operation === "difficulty")
      response.metrics = mergedDifficulty(settled, request.keywords);
    if (request.operation === "suggestions" && response.metrics)
      response.metrics = response.metrics.slice(0, request.limit);
    if (!saved.receipts.length)
      await access("spend.write", (tx) =>
        checkpoint(tx, key, {
          ...saved,
          receipts: settled.map((row) => ({
            key: stage(key),
            id: row.id,
            status: row.status,
            cached: row.id !== paid,
            costMicros:
              row.id === paid ? (row.response?.costMicros ?? null) : 0,
            provider: "DataForSEO",
          })),
        }),
      );
    results.set(key, response);
    return {
      response,
      cached: !paid,
      settledAt: +(current.settledAt ?? current.createdAt),
    };
  };
  function saveDemand(result: ResearchResult) {
    return access("spend.write", async (tx) => {
      const [changed] = await tx
        .update(runs)
        .set({ result })
        .where(current)
        .returning({ id: runs.id });
      if (!changed) throw new ResearchPaused();
    });
  }
  return { model, purchase, results, saveDemand };
}
function ordered(rows: KeywordTask[], ids: string[]) {
  const map = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => map.get(id)!);
}

export function mergedDifficulty(
  rows: Pick<KeywordTask, "input" | "response">[],
  keywords: string[],
) {
  const scores = new Map<string, KeywordMetric | undefined>();
  for (const row of rows) {
    const values = new Map(row.response?.metrics?.map((m) => [m.keyword, m]));
    for (const keyword of row.input.keywords)
      if (!scores.has(keyword)) scores.set(keyword, values.get(keyword));
  }
  return keywords.flatMap((k) => scores.get(k) ?? []);
}
