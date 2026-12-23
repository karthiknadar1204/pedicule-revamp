import { createHash } from "node:crypto";
import {
  can,
  type CurrentUser,
  type KeywordCountry,
  type KeywordRequest,
  type KeywordResearch,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import { balances, lockBudget, periodOf } from "./budgets";
import type { Database } from "./index";
import {
  keywordRuns,
  type KeywordRun,
  type KeywordStep,
} from "./keyword-schema";
import { keywordSeeds } from "./keyword-seeds";
import { usableConnection } from "./provider-credentials";
import { connections } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { authorize, required, tenant, type Tx, WorkspaceError } from "./tenant";
import { projects } from "./workspace-schema";

const settings = "dataforseo:google:en:suggestions20:related10:desktop10:v1";
const day = 86400000;
type Seeds = KeywordResearch["seeds"];
type Row = KeywordResearch["keywords"][number];

function researchPlan(
  runs: KeywordRun[],
  seeds: Seeds,
  domain: string | null,
  now: number,
) {
  const steps: KeywordStep[] = [];
  let cached = 0;
  const fresh = new Map<KeywordStep["operation"], Set<string>>();
  const overview = new Set<string>();
  fresh.set("overview", overview);
  for (const run of runs) {
    for (const { operation, keywords, receipts } of run.steps) {
      if (
        now - run.createdAt.getTime() >=
        (operation === "rank" ? 1 : 30) * day
      )
        continue;
      if (receipts[0]?.status === "complete") {
        for (const item of receipts[0].metrics ?? [])
          overview.add(item.keyword);
      }
      const hits = fresh.get(operation) ?? new Set<string>();
      for (const [i, keyword] of keywords.entries()) {
        if (receipts[operation === "rank" ? i : 0]?.status === "complete")
          hits.add(keyword);
      }
      fresh.set(operation, hits);
    }
  }
  function add(
    operation: KeywordStep["operation"],
    keywords: string[],
    price: (count: number) => number,
  ) {
    if (!keywords.length) return;
    const missing = keywords.filter((k) => !fresh.get(operation)?.has(k));
    cached +=
      operation === "rank"
        ? keywords.length - missing.length
        : Number(!missing.length);
    if (missing.length)
      steps.push({
        operation,
        keywords: missing,
        estimate: price(missing.length),
        receipts: [],
      });
  }
  if (domain && seeds.length) {
    const main = seeds.slice(0, 1).map((s) => s.keyword);
    add(
      "overview",
      seeds.map((s) => s.keyword),
      (n) => 12000 + 120 * n,
    );
    add("ideas", main, () => 14400);
    add("related", main, () => 13200);
    add("domain", [domain], () => 24036);
    add(
      "rank",
      seeds.filter((s) => s.track).map((s) => s.keyword),
      (n) => 600 * n,
    );
  }
  const tasks = steps.reduce(
    (n, s) => n + (s.operation === "rank" ? s.keywords.length : 1),
    0,
  );
  const estimateMicros = steps.reduce((n, s) => n + s.estimate, 0);
  return { steps, cached, tasks, estimateMicros };
}

function summary(run: KeywordRun) {
  const { id, status, spentMicros, reservedMicros, createdAt } = run;
  const receipts = run.steps.flatMap(({ operation, keywords, receipts }) =>
    receipts.map(({ id, code, status, costMicros }, i) => ({
      id,
      operation,
      code,
      status,
      costMicros,
      keyword: operation === "rank" ? (keywords[i] ?? null) : null,
    })),
  );
  return {
    id,
    status,
    spentMicros,
    reservedMicros,
    createdAt: createdAt.toISOString(),
    receipts,
  };
}

function evidence(runs: KeywordRun[], seeds: Seeds) {
  const rows = new Map<string, Row>();
  let strength: KeywordResearch["strength"] = null;
  const measured = new Set<string>();
  const expanded = new Set<string>();
  const main = seeds[0]?.keyword;
  function entry(keyword: string, source: string) {
    const row = rows.get(keyword) ?? {
      keyword,
      source,
      volume: null,
      intent: null,
      difficulty: null,
      checkedAt: null,
      position: null,
      results: [],
      history: [],
    };
    rows.set(keyword, row);
    return row;
  }
  if (runs.length) for (const seed of seeds) entry(seed.keyword, seed.source);
  for (const run of runs) {
    const date = run.createdAt.toISOString();
    for (const step of run.steps) {
      const { operation, keywords } = step;
      const expansion = operation === "ideas" || operation === "related";
      const includeIdeas =
        expansion && keywords[0] === main && !expanded.has(operation);
      for (const [i, receipt] of step.receipts.entries()) {
        if (receipt.status !== "complete") continue;
        if (includeIdeas) expanded.add(operation);
        if (receipt.strength) strength ??= receipt.strength;
        for (const metric of receipt.metrics ?? []) {
          if (
            measured.has(metric.keyword) ||
            (!includeIdeas && !rows.has(metric.keyword))
          )
            continue;
          measured.add(metric.keyword);
          Object.assign(
            entry(
              metric.keyword,
              operation === "related" ? "Related" : "Keyword idea",
            ),
            metric,
          );
        }
        if (operation === "overview")
          for (const term of keywords) measured.add(term);
        const keyword = keywords[i];
        if (!keyword || !receipt.results) continue;
        const row = rows.get(keyword);
        if (!row) continue;
        const position =
          receipt.results.find(
            (r) =>
              r.domain === run.domain || r.domain.endsWith("." + run.domain),
          )?.position ?? null;
        row.history.push({ date, position });
        if (!row.checkedAt)
          Object.assign(row, {
            checkedAt: date,
            position,
            results: receipt.results,
          });
      }
    }
  }
  const keywords = [...rows.values()].sort(
    (a, b) =>
      (b.volume ?? -1) - (a.volume ?? -1) ||
      (a.difficulty ?? 101) - (b.difficulty ?? 101),
  );
  return { keywords, strength };
}

async function loadResearch(
  tx: Tx,
  scope: ProviderScope,
  country: KeywordCountry,
) {
  const profile = await keywordSeeds(tx, { ...scope, country });
  const { domain } = profile;

  const runs = domain
    ? await tx
        .select()
        .from(keywordRuns)
        .where(
          and(
            matches(scope, keywordRuns),
            eq(keywordRuns.domain, domain),
            eq(keywordRuns.country, country),
            eq(keywordRuns.settings, settings),
          ),
        )
        .orderBy(desc(keywordRuns.createdAt))
        .limit(90)
    : [];

  return { profile, runs };
}

export async function savedResearch(
  tx: Tx,
  scope: ProviderScope,
  country: KeywordCountry,
) {
  const { profile, runs } = await loadResearch(tx, scope, country);
  const completed = runs.filter((r) =>
    r.steps.some((s) =>
      s.receipts.some((receipt) => receipt.status === "complete"),
    ),
  );
  return {
    ...profile,
    ...evidence(completed, profile.seeds),
    researchedAt: completed[0]?.createdAt.toISOString() ?? null,
  };
}

export function keywordResearchService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vaultKey: string | undefined,
) {
  const { workspaceId, projectId } = scope;
  async function report(
    country: KeywordCountry,
    request?: KeywordRequest,
  ): Promise<KeywordResearch> {
    return tenant(database, actor).scoped(
      workspaceId,
      projectId,
      request ? "write" : "read",
      async (tx, role) => {
        const [project] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.workspaceId, workspaceId),
              eq(projects.id, projectId),
            ),
          );
        required(project);
        authorize(role, "reports.read");
        const now = new Date();
        const period = periodOf(now);
        const { profile, runs } = await loadResearch(tx, scope, country);
        const { domain, seeds } = profile;
        const latest = runs[0];
        const { steps, ...plan } = researchPlan(
          runs,
          seeds,
          domain,
          now.getTime(),
        );
        const permitted = can(role, "spend");
        const [connection] =
          permitted && vaultKey
            ? await tx
                .select({ id: connections.id, version: connections.version })
                .from(connections)
                .where(
                  and(
                    matches(scope, connections),
                    eq(connections.supplier, "dataforseo"),
                    eq(connections.status, "verified"),
                    sql`pedicule.connection_granted(${workspaceId},${projectId},${connections.ownerId})`,
                  ),
                )
                .orderBy(desc(connections.updatedAt), desc(connections.id))
                .limit(1)
            : [];
        const quote = createHash("sha256")
          .update(
            JSON.stringify([
              scope,
              domain,
              country,
              settings,
              period,
              latest?.id,
              connection,
              steps,
            ]),
          )
          .digest("hex");
        let blocked: KeywordResearch["blocked"] = null;
        if (!domain) blocked = "website";
        else if (!seeds.length) blocked = "seeds";
        else if (!permitted) blocked = "permission";
        else if (latest?.status === "uncertain") blocked = "uncertain";
        else if (!connection) blocked = "connection";
        const active =
          latest?.status === "queued" || latest?.status === "running";
        if (!blocked && plan.tasks && !active) {
          if (request) await lockBudget(tx, scope, "customer", period);
          const budget = (await balances(tx, scope, actor.id, period)).find(
            (b) => b.funding === "customer",
          );
          if (
            !budget ||
            budget.availableMicros < plan.estimateMicros ||
            budget.availableUnits < plan.tasks
          )
            blocked = "budget";
        }
        const data = {
          ...profile,
          country,
          ...plan,
          quote,
          blocked,
          run: latest ? summary(latest) : null,
          ...evidence(runs, seeds),
        };
        if (!request || active || !plan.tasks) return data;
        if (!permitted) throw new WorkspaceError(403, "FORBIDDEN");
        if (!connection)
          throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
        if (blocked === "budget")
          throw new WorkspaceError(409, "BUDGET_EXCEEDED");
        if (blocked === "uncertain")
          throw new WorkspaceError(409, "RESEARCH_UNCERTAIN");
        if (!domain || blocked || request.quote !== quote)
          throw new WorkspaceError(409, "QUOTE_CHANGED");
        await usableConnection(tx, scope, connection.id, vaultKey);
        const [run] = await tx
          .insert(keywordRuns)
          .values({
            ...scope,
            actorId: actor.id,
            connectionId: connection.id,
            version: connection.version,
            domain,
            country,
            settings,
            steps,
            period,
            reservedMicros: plan.estimateMicros,
            reservedUnits: plan.tasks,
          })
          .returning();
        if (!run) throw new WorkspaceError(409, "QUOTE_CHANGED");
        return { ...data, run: summary(run) };
      },
    );
  }
  return { report };
}
