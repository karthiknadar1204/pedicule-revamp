import { createHash } from "node:crypto";
import {
  can,
  type CurrentUser,
  type KeywordCountry,
  type KeywordRequest,
  type KeywordResponse,
  type KeywordResearch,
} from "@repo/contracts";
import { and, desc, eq, sql, inArray } from "drizzle-orm";
import { periodOf } from "./project-usage";
import type { Database } from "./index";
import {
  keywordRuns,
  type KeywordRun,
  type KeywordStep,
} from "./keyword-schema";
import { readDiscovery } from "./discovery";
import { rankPosition, rankSchedule, rankMicros } from "./rank-tracking";
import { market } from "./research-market";
import { keywordSeeds, normalizeSeed } from "./keyword-seeds";
import { recoveryCache } from "./keyword-planner";
export { nextKeywordWork } from "./keyword-purchases";
import { usableConnection } from "./provider-credentials";
import { connections } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { authorize, required, tenant, type Tx, WorkspaceError } from "./tenant";
import { projects } from "./workspace-schema";

const legacy = "dataforseo:google:en:suggestions20:related10:desktop10:v1";
const day = 86400000;
type Seeds = KeywordResearch["seeds"];
type Row = KeywordResearch["keywords"][number];

export function researchPlan(
  runs: KeywordRun[],
  seeds: Seeds,
  language: string,
  domain: string | null,
  now: number,
) {
  const steps: KeywordStep[] = [];
  const ranks = rankSchedule(runs, seeds, now, language);
  let cached = 0;
  const fresh = new Map<KeywordStep["operation"], Set<string>>();
  const overview = new Set<string>();
  fresh.set("overview", overview);
  for (const run of runs) {
    if (now - run.createdAt.getTime() >= 30 * day) continue;
    for (const {
      operation,
      keywords,
      receipts,
      language: locale,
    } of run.steps) {
      const receipt = receipts[0];
      if (
        operation === "rank" ||
        operation === "snapshot" ||
        operation === "difficulty" ||
        receipt?.status !== "complete"
      )
        continue;
      if ((locale ?? "en") !== language) continue;
      for (const item of receipt.metrics ?? []) {
        overview.add(item.keyword);
      }
      const kind = operation === "suggestions" ? "ideas" : operation;
      const hits = fresh.get(kind) ?? new Set<string>();
      for (const keyword of keywords) hits.add(keyword);
      fresh.set(kind, hits);
    }
  }
  function add(
    operation: Exclude<KeywordStep["operation"], "rank">,
    keywords: string[],
    price: (count: number) => number,
  ) {
    if (!keywords.length) return;
    const missing = keywords.filter((k) => !fresh.get(operation)?.has(k));
    cached += Number(!missing.length);
    if (missing.length)
      steps.push({
        operation,
        keywords: missing,
        language,
        estimate: price(missing.length),
        receipts: [],
      });
  }
  if (domain && seeds.length) {
    const main = seeds[0]!.keyword;
    const wider = seeds.find(
      (s) => s.source === "Audience research" && s.keyword !== main,
    );
    add(
      "overview",
      seeds.map((s) => s.keyword),
      (n) => 12000 + 120 * n,
    );
    const phrases = wider ? [main, wider.keyword] : [main];
    for (const phrase of phrases) {
      add("ideas", [phrase], () => 14400);
      add("related", [phrase], () => 13200);
    }
    add("domain", [domain], () => 24036);
    cached += ranks.skipped;
    if (ranks.due.length)
      steps.push({
        operation: "rank",
        keywords: ranks.due,
        language,
        depth: ranks.depth,
        verifyDrop: ranks.verify,
        estimate: ranks.due.length * rankMicros(ranks.depth),
        receipts: [],
      });
  }
  const tasks = steps.reduce(
    (n, s) => n + (s.operation === "rank" ? s.keywords.length : 1),
    ranks.verify.length,
  );
  const estimateMicros = steps.reduce(
    (n, s) => n + s.estimate,
    ranks.verify.length * rankMicros(100),
  );
  return {
    steps,
    cached,
    tasks,
    estimateMicros,
    rankDepth: ranks.due.length ? ranks.depth : null,
    confirmation: ranks.confirmation || ranks.verify.length > 0,
  };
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
      keyword:
        operation === "rank" || operation === "snapshot"
          ? (keywords[i] ?? null)
          : null,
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

export function keywordEvidence(
  runs: KeywordRun[],
  seeds: Seeds,
  now: number,
  language: string,
) {
  const difficulty = recoveryCache(runs, language, now);
  const snapshots = new Map<
    string,
    { date: string; domain: string; receipt: KeywordResponse }
  >();
  const rows = new Map<string, Row>();
  let strength: KeywordResearch["strength"] = null;
  const measured = new Set<string>();
  const groups = new Map<string, string>();
  const origins = new Map<string, { seed: string; time: number }>();
  const expanded = new Set<string>();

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
    const age = now - run.createdAt.getTime();
    const steps = [...run.steps].sort(
      (a, b) => (b.depth ?? 0) - (a.depth ?? 0),
    );
    for (const step of steps) {
      const { operation, keywords } = step;
      if ((step.language ?? "en") !== language || operation === "difficulty")
        continue;
      if (operation === "snapshot") {
        const receipt = step.receipts[0];
        const keyword = keywords[0];
        if (
          keyword &&
          age < 7 * day &&
          receipt?.status === "complete" &&
          receipt.results
        ) {
          const key = normalizeSeed(keyword);
          if (!snapshots.has(key))
            snapshots.set(key, { date, domain: run.domain, receipt });
        }
        continue;
      }
      const expansion =
        operation === "ideas" ||
        operation === "related" ||
        operation === "suggestions";
      const source = operation + ":" + keywords[0];
      const includeIdeas = expansion && !expanded.has(source);
      if (operation !== "rank" && age >= 30 * day) continue;
      for (const [i, receipt] of step.receipts.entries()) {
        if (receipt.status !== "complete") continue;
        if (includeIdeas) expanded.add(source);
        if (receipt.strength) strength ??= receipt.strength;
        for (const metric of receipt.metrics ?? []) {
          const key = normalizeSeed(metric.keyword);
          const subject = step.seedGroups?.[key];
          if (
            operation === "overview" &&
            typeof subject === "string" &&
            subject &&
            !groups.has(key)
          )
            groups.set(key, subject);
          if (operation === "suggestions" && keywords[0]) {
            const time = run.createdAt.getTime();
            const origin = origins.get(key);
            if (!origin || time < origin.time)
              origins.set(key, { seed: normalizeSeed(keywords[0]), time });
          }
          if (
            measured.has(metric.keyword) ||
            (!includeIdeas &&
              operation !== "overview" &&
              !rows.has(metric.keyword))
          )
            continue;
          measured.add(metric.keyword);
          Object.assign(
            entry(
              metric.keyword,
              operation === "related"
                ? "Related"
                : operation === "overview"
                  ? "Audience research"
                  : "Keyword idea",
            ),
            {
              ...metric,
              difficulty:
                metric.difficulty ??
                difficulty.get(normalizeSeed(metric.keyword)) ??
                null,
            },
          );
        }
        if (operation === "overview")
          for (const term of keywords) measured.add(term);
        const keyword = keywords[i];
        if (!keyword || !receipt.results) continue;
        const row =
          rows.get(keyword) ??
          (age < 7 * day ? entry(keyword, "Rank tracking") : null);
        if (!row || row.history[0]?.date === date) continue;
        const position = rankPosition(run.domain, receipt);
        row.history.push({ date, position });
        if (!row.checkedAt && age < 7 * day) {
          Object.assign(row, {
            checkedAt: date,
            position,
            results: receipt.results,
            depth: step.depth ?? 10,
            peopleAlsoAsk: receipt.peopleAlsoAsk,
            relatedSearches: receipt.relatedSearches,
            aiOverview: receipt.aiOverview,
            forumBlocks: receipt.forumBlocks,
          });
        }
      }
    }
  }
  for (const row of rows.values()) {
    const key = normalizeSeed(row.keyword);
    const cluster = groups.get(key) ?? origins.get(key)?.seed;
    if (cluster) row.cluster = cluster;
    const sample = snapshots.get(key);
    if (
      !sample?.receipt.results ||
      (row.checkedAt && row.checkedAt >= sample.date)
    )
      continue;
    const snapshot = sample.receipt;
    row.depth = 10;
    row.checkedAt = sample.date;
    row.position = rankPosition(sample.domain, snapshot);
    row.aiOverview = snapshot.aiOverview;
    row.forumBlocks = snapshot.forumBlocks;
    row.peopleAlsoAsk = snapshot.peopleAlsoAsk;
    row.relatedSearches = snapshot.relatedSearches;
    row.results = sample.receipt.results;
  }
  const keywords = [...rows.values()].sort(
    (a, b) =>
      (b.volume ?? -1) - (a.volume ?? -1) ||
      (a.difficulty ?? 101) - (b.difficulty ?? 101),
  );
  return { keywords, strength };
}

export async function loadResearch(
  tx: Tx,
  scope: ProviderScope,
  country: KeywordCountry,
  candidateSource?: typeof keywordSeeds,
) {
  const profile = await (candidateSource ?? keywordSeeds)(tx, {
    ...scope,
    country,
  });
  const { domain } = profile;

  const manual = `dataforseo:google:${profile.language}:suggestions20:related10:tracked:v2`;
  const progressive = `dataforseo:google:${profile.language}:suggestions100:bulkKD:live10:v3`;
  const settings = candidateSource ? progressive : manual;
  const history = [progressive, manual];
  if (profile.language === "en") history.push(legacy);
  const runs = domain
    ? await tx
        .select()
        .from(keywordRuns)
        .where(
          and(
            matches(scope, keywordRuns),
            eq(keywordRuns.domain, domain),
            eq(keywordRuns.country, country),
            inArray(keywordRuns.settings, history),
          ),
        )
        .orderBy(desc(keywordRuns.createdAt))
        .limit(90)
    : [];

  return { profile, runs, settings };
}

export async function savedResearch(
  tx: Tx,
  scope: ProviderScope,
  country: KeywordCountry,
) {
  const { profile, runs } = await loadResearch(tx, scope, country);
  const now = Date.now();
  const completed = runs.filter((r) =>
    r.steps.some(
      (s) =>
        now - r.createdAt.getTime() <
          (s.operation === "rank" || s.operation === "snapshot" ? 7 : 30) *
            day && s.receipts.some((receipt) => receipt.status === "complete"),
    ),
  );
  return {
    ...profile,
    ...keywordEvidence(completed, profile.seeds, now, profile.language),
    automated: completed.some((run) => run.analysisId),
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
    selected?: KeywordCountry,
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
        const country = selected ?? (await market(tx, scope));
        const now = new Date();
        const period = periodOf(now);
        const { profile, runs, settings } = await loadResearch(
          tx,
          scope,
          country,
        );
        const { domain, language } = profile;
        const discovery = await readDiscovery(tx, { ...scope, country });
        const seeds = profile.seeds.slice();
        if (
          discovery &&
          discovery !== "pending" &&
          discovery.language.split("-")[0] === language
        ) {
          const current = new Set(seeds.map((s) => s.keyword));
          const suggested = discovery.seeds
            .filter((q) => !current.has(q))
            .slice(0, 4);
          seeds.splice(
            Math.min(3, seeds.length),
            0,
            ...suggested.map((keyword) => ({
              keyword,
              source: "Audience research",
              track: false,
            })),
          );
          seeds.splice(10);
        }
        const latest = runs[0];
        const { steps, ...plan } = researchPlan(
          runs,
          seeds,
          language,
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
        const data = {
          ...profile,
          seeds,
          country,
          ...plan,
          quote,
          blocked,
          run: latest ? summary(latest) : null,
          ...keywordEvidence(runs, seeds, now.getTime(), language),
        };
        if (!request || active || !plan.tasks) return data;
        if (!permitted) throw new WorkspaceError(403, "FORBIDDEN");
        if (!connection)
          throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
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
