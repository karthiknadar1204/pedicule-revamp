import { deployments } from "./action-schema";
import { pageKey } from "./search-history";
import { searchContext } from "./search-dashboard";
import { createHash } from "node:crypto";
import { and, eq, desc, isNotNull, inArray, gte, lte, sql } from "drizzle-orm";
import type {
  ResearchCandidate,
  ResearchDashboard,
  ResearchSchedule,
} from "@repo/contracts";
import { executionPlan } from "./automation";
import { searchDaily } from "./google-schema";
import { inventories } from "./inventory-schema";
import { scopeChanged, verifiedSite } from "./inventory";
import { day, defaultMarket, type Market } from "./keyword-rules";
import { keywordTasks } from "./keyword-schema";
import { keywordAccount, marketFor, inMarket } from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import { researchRuns } from "./research-schema";
import { preferences } from "./setup-rules";
import { projects } from "./workspace-schema";
import { WorkspaceError, type Tx } from "./tenant";
import {
  backlogTarget,
  targetApprovedIdeas,
  openCluster,
  type ResearchHistory,
  type ResearchProfile,
  type SearchDay,
} from "./research-choices";
import { type BackoffState, nextBackoffState } from "./research-engine-policy";

export type ResearchInput = {
  authorization: string;
  market: Market;
  profile: ResearchProfile;
  projectCreated: string;
  history: ResearchHistory;
  recent: { keyword: string; createdAt: string }[];
  open: string[];
  pillar: string | null;
  stats: { approved: number; total: number; fromSearch: number };
  articlesPerWeek: number;
  dead: string[];
  backoff: BackoffState;
  indexedCount: number;
  lastRating?: number | null;
};
export const initialResearch: ResearchSchedule = {
  enabled: false,
  policy: "default",
  articlesPerWeek: 1,
};

async function demand(tx: Tx, scope: ProviderScope, linkId: string, now: Date) {
  const rows = await tx
    .select({
      date: searchDaily.date,
      key: searchDaily.key,
      report: searchDaily.report,
      impressions: searchDaily.impressions,
      position: searchDaily.position,
    })
    .from(searchDaily)
    .where(
      and(
        matches(scope, searchDaily),
        eq(searchDaily.linkId, linkId),
        eq(searchDaily.published, true),
        inArray(searchDaily.report, ["queries", "totals"]),
        gte(
          searchDaily.date,
          new Date(+now - 28 * day).toISOString().slice(0, 10),
        ),
        lte(searchDaily.date, now.toISOString().slice(0, 10)),
      ),
    )
    .orderBy(
      desc(searchDaily.date),
      desc(searchDaily.impressions),
      searchDaily.key,
    );
  const byDay = new Map<string, SearchDay>();
  for (const row of rows) {
    const entry = byDay.get(row.date) ?? {
      date: row.date,
      queries: [] as SearchDay["queries"],
    };
    if (row.report === "queries" && row.key)
      entry.queries.push({
        query: row.key,
        impressions: row.impressions,
        position: row.position ?? 100,
      });
    byDay.set(row.date, entry);
  }
  return [...byDay.values()];
}

async function indexedPublications(
  tx: Tx,
  scope: ProviderScope,
  articles: Awaited<ReturnType<typeof searchContext>>["articles"],
) {
  const indexed = new Map<string, number>();
  for (const article of articles) {
    const key = pageKey(article.page);
    if (key && article.indexedAt)
      indexed.set(key, Date.parse(article.indexedAt));
  }
  if (!indexed.size) return 0;
  const verified = await tx
    .select({
      url: deployments.url,
      publishedAt: deployments.publishedAt,
      proof: deployments.proof,
    })
    .from(deployments)
    .where(
      and(
        matches(scope, deployments),
        sql`(${deployments.proof}->>'newPage'='true' OR ${deployments.proof}->>'rollback'='true')`,
      ),
    )
    .orderBy(desc(deployments.verifiedAt), desc(deployments.id));
  return countIndexedPublications(indexed, verified);
}

export function countIndexedPublications(
  indexed: Map<string, number>,
  newestFirst: {
    url: string;
    publishedAt: Date;
    proof: { newPage: boolean; rollback: boolean; afterHash: string };
  }[],
) {
  const seen = new Set<string>();
  let count = 0;
  for (const row of newestFirst) {
    const key = pageKey(row.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const indexedAt = indexed.get(key);
    if (
      row.proof.newPage &&
      !row.proof.rollback &&
      row.proof.afterHash &&
      indexedAt !== undefined &&
      indexedAt >= +row.publishedAt
    )
      count++;
  }
  return count;
}

async function keywordVolumes(
  tx: Tx,
  scope: ProviderScope,
  market: Market,
  domain: string,
  now: Date,
) {
  const rows = await tx.execute<{ keyword: string; volume: number | null }>(sql`
    select metric->>'keyword' as keyword,
      (array_agg((metric->>'volume')::int order by ${keywordTasks.settledAt} desc, ${keywordTasks.id}) filter (where metric->>'volume' is not null))[1] as volume
    from ${keywordTasks} cross join lateral jsonb_array_elements(${keywordTasks.response}->'metrics') as metric
    where ${inMarket(scope, market, domain)} and ${keywordTasks.status}='complete'
    and ${keywordTasks.settledAt}>=${new Date(+now - 30 * day)}
    group by metric->>'keyword'`);
  return new Map(rows.rows.map((row) => [row.keyword, row.volume]));
}

export async function researchAuthorization(
  tx: Tx,
  scope: ProviderScope,
  vault: string | undefined,
) {
  const account = await keywordAccount(tx, scope, vault);
  const plan = async (role: "researcher" | "judge") =>
    executionPlan(tx, scope, role).catch((error) => {
      if (error instanceof WorkspaceError) return null;
      throw error;
    });
  const researcher = await plan("researcher"),
    judge = await plan("judge");
  const authorization = createHash("sha256")
    .update(JSON.stringify([account?.id, account?.version, researcher, judge]))
    .digest("hex");
  return { data: !!account, models: !!researcher && !!judge, authorization };
}
type Idea = Pick<
  ResearchCandidate,
  "status" | "source" | "keyword" | "reason" | "cluster" | "volume"
> & { createdAt: string };
async function previous(
  tx: Tx,
  scope: ProviderScope,
  url: string,
  market: Market,
  now: Date,
) {
  const rows = await tx
    .select({
      status: researchRuns.status,
      createdAt: researchRuns.createdAt,
      ideas: sql<Idea[]>`(select coalesce(jsonb_agg(jsonb_build_object(
     'status',c->'status','source',c->'source','keyword',c->'keyword','reason',c->'reason','cluster',c->'cluster','volume',c->'volume'
   ) order by n),'[]') from jsonb_array_elements(${researchRuns.result}->'candidates') with ordinality as candidate(c,n)
    where c->>'status' in ('approved','pending') or (c->>'source'='discovery' and c->>'status'='rejected'))`,
      dead: sql<string[]>`${researchRuns.result}->'deadSeeds'`,
      ran: sql<boolean>`${researchRuns.result}->>'engine' is not null`,
      local: sql<boolean>`${researchRuns.input}->'market'->>'country'=${market.country} and ${researchRuns.input}->'market'->>'language'=${market.language}`,
    })
    .from(researchRuns)
    .where(
      and(
        matches(scope, researchRuns),
        inArray(researchRuns.status, ["completed", "skipped", "failed"]),
        isNotNull(researchRuns.result),
        sql`${researchRuns.request}->>'shadow'='false' and ${researchRuns.input}->'profile'->>'url'=${url}`,
      ),
    )
    .orderBy(desc(researchRuns.createdAt), desc(researchRuns.id));
  let backoff: BackoffState = {
    recent_added: [],
    research_backoff_until: null,
  };
  const dead = new Set<string>();
  for (const row of [...rows].reverse()) {
    if (!row.ran) continue;
    backoff = nextBackoffState(
      backoff,
      row.ideas.filter(
        (i) => i.source === "discovery" && i.status !== "rejected",
      ).length,
      row.createdAt,
    );
    if (row.local && +now - +row.createdAt <= 30 * day)
      for (const seed of row.dead ?? []) dead.add(seed);
  }
  const ideas = rows.flatMap((r) =>
    r.ideas.map((i) => ({ ...i, createdAt: r.createdAt.toISOString() })),
  );
  return {
    ideas,
    backoff,
    dead: [...dead],
    latest: rows.find((r) => r.status !== "failed")?.createdAt,
  };
}
export async function researchInput(
  tx: Tx,
  scope: ProviderScope,
  actorId: string,
  vault: string | undefined,
  now: Date,
) {
  const site = await verifiedSite(tx, scope);
  const [project] = await tx
    .select({ createdAt: projects.createdAt })
    .from(projects)
    .where(
      and(
        eq(projects.id, scope.projectId),
        eq(projects.workspaceId, scope.workspaceId),
      ),
    );
  const [scan] = await tx
    .select()
    .from(inventories)
    .where(matches(scope, inventories));
  const current = site && scan && !scopeChanged(site, scan) ? scan : null;
  const profile = current?.profile;
  const prefs = site ? preferences(site, null, profile ?? null) : null;
  const market = defaultMarket(prefs?.country ?? "", prefs?.language ?? "");
  const domain = site?.hostname.replace(/^www\./, "") ?? "";
  const stored = await marketFor(tx, scope, market);
  const settings = stored?.research ?? initialResearch;
  const keys = await researchAuthorization(tx, scope, vault);
  const { ideas, backoff, dead, latest } = await previous(
    tx,
    scope,
    site?.url ?? "",
    market,
    now,
  );
  const live = ideas.filter((i) => i.status !== "rejected");
  const approved = live.filter((i) => i.status === "approved");
  const context = site ? await searchContext(tx, scope) : null;
  const search = context?.link
    ? await demand(tx, scope, context.link.id, now)
    : [];
  const [strength] = await tx
    .select({
      rating: sql<number>`(${keywordTasks.response}->'strength'->>'rating')::float`,
    })
    .from(keywordTasks)
    .where(
      and(
        inMarket(scope, market, domain),
        eq(keywordTasks.status, "complete"),
        sql`${keywordTasks.input}->>'operation'='domain' and ${keywordTasks.response}->'strength'->>'rating' is not null`,
      ),
    )
    .orderBy(desc(keywordTasks.settledAt))
    .limit(1);
  const known = await keywordVolumes(tx, scope, market, domain, now);
  const tracked = (stored?.tracked ?? [])
    .map((t) => ({
      keyword: t.keyword,
      volume: known.get(t.keyword) ?? t.reported?.volume ?? null,
    }))
    .sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1))
    .map((t) => t.keyword);
  const pages =
    current?.snapshot?.pages.map((p) => ({
      url: p.url,
      title: p.title,
      keywords: p.headings,
    })) ?? [];
  const common: string[] = [];
  if (!site) common.push("Verify the project website.");
  if (!profile || !prefs?.description)
    common.push("Complete the website profile.");
  if (!pages.length)
    common.push("Scan the website to identify existing topics.");
  if (
    prefs &&
    (prefs.country !== market.country || prefs.language !== market.language)
  )
    common.push("Select a supported research market.");
  if (!keys.data) common.push("Connect a verified DataForSEO account.");
  if (!keys.models)
    common.push("Connect models for research and qualification.");
  const repo = site?.setup?.repository;
  const review = site?.setup?.repositoryReview;
  const inspection = review?.inspection;
  const blockers = [...common];
  if (!repo?.canPublish || repo.ownerId !== actorId)
    blockers.push("Connect a writable GitHub repository.");
  else if (
    site?.setup?.githubJob ||
    review?.verdict !== "match" ||
    !inspection ||
    inspection.identity.verdict !== "match" ||
    inspection.site !== site?.url ||
    inspection.sha !== repo.sha ||
    inspection.proposal ||
    inspection.preview?.status !== "complete"
  )
    blockers.push("Verify that the GitHub repository builds this website.");
  const { articlesPerWeek } = settings;
  const readiness: ResearchDashboard["readiness"] = {
    ...market,
    blockers,
    comparisonBlockers: common,
    pages: pages.length,
    tracked: tracked.length,
    rejected: ideas.length - live.length,
    measured: known.size,
    approved: approved.length,
    target: targetApprovedIdeas(articlesPerWeek),
    inventory: live.length,
    backlog: backlogTarget(articlesPerWeek),
    searchDays: search.length,
    backoffUntil: backoff.research_backoff_until,
  };
  const input: ResearchInput | null =
    !site || !profile || !prefs || !project
      ? null
      : {
          authorization: keys.authorization,
          lastRating: strength?.rating ?? null,
          market,
          projectCreated: project.createdAt.toISOString(),
          profile: {
            name: prefs.company,
            domain,
            url: site.url,
            about: prefs.description,
            tagline: profile.tagline,
            details: [
              profile.long,
              profile.audience,
              ...profile.problems,
              ...profile.differentiators,
            ]
              .filter(Boolean)
              .join("\n"),
            categories: profile.categories,
            tags: profile.tags,
            capabilities: [...profile.offerings, ...prefs.ownerFacts],
            market: market.country,
            language: market.language,
            blockedTopics: settings.blockedTopics ?? [],
          },
          history: {
            pages,
            tracked,
            search,
            topics: ideas
              .slice(0, 2000)
              .map((i) => ({ keyword: i.keyword, title: null })),
            approved: [...approved]
              .sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1))
              .map((i) => i.keyword),
            rejected: ideas
              .filter((i) => i.status === "rejected")
              .slice(0, 25)
              .map(({ keyword, reason }) => ({ keyword, reason })),
          },
          recent: live
            .slice(0, 10)
            .map(({ keyword, createdAt }) => ({ keyword, createdAt })),
          open: [
            ...new Set(
              live.slice(0, 500).flatMap((r) => (r.cluster ? [r.cluster] : [])),
            ),
          ],
          pillar: openCluster(approved.map((r) => r.cluster)),
          stats: {
            approved: approved.length,
            total: live.length,
            fromSearch: live.filter((i) => i.source === "search").length,
          },
          articlesPerWeek,
          backoff,
          dead,
          indexedCount: await indexedPublications(
            tx,
            scope,
            context?.articles ?? [],
          ),
        };
  return { input, readiness, settings, stored, latest, market };
}
