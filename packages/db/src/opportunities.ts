import { keywordThresholds, matchingThresholds } from "./keyword-planner";
import {
  ownsSourcePage,
  keywordLocations,
  type CrawlPage,
  type CurrentUser,
  type KeywordCountry,
  type Opportunity,
  type OpportunityReport,
  type KeywordResearch,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { readDiscovery, applyDiscovery, reviewedSearches } from "./discovery";
import { market } from "./research-market";
import { savedResearch } from "./keyword-research";
import { expansion } from "./search-opportunities";
import { planTopics } from "./opportunity-planner";
import { opportunitySignals } from "./opportunity-signals";
import type { ProviderScope } from "./provider-targets";
import { authorize, required, tenant, type Tx } from "./tenant";
import { projects } from "./workspace-schema";

type Scope = ProviderScope & { country: KeywordCountry };
type Search = Opportunity["search"][number];

async function website(
  tx: Tx,
  { workspaceId, projectId }: Scope,
  domain: string | null,
) {
  const { rows } = await tx.execute<{
    finished: string;
    truncated: boolean;
    data: CrawlPage;
    exclusions: string[];
  }>(sql`
   with latest as (
     select c.task_id,t.finished_at,s.exclusions,(c.checkpoint->>'truncated')::boolean as truncated
     from site_profiles s join site_crawls c using(workspace_id,project_id)
       join tasks t on t.id=c.task_id
     where s.workspace_id=${workspaceId} and s.project_id=${projectId} and s.reviewed
       and pedicule.host_verified(s.workspace_id,s.project_id,s.hostname)
       and c.task_id=pedicule.usable_crawl(s.workspace_id,s.project_id)
     order by c.created_at desc,c.task_id limit 1
   )
   select l.finished_at::text as finished,l.truncated,l.exclusions,v.data
   from latest l join site_crawl_pages p using(task_id)
     join site_content_versions v using(workspace_id,project_id,url,version)
   where p.workspace_id=${workspaceId} and p.project_id=${projectId} order by v.created_at desc,p.url`);
  const domains = new Set(domain ? [domain] : []);
  const exclusions = rows[0]?.exclusions ?? [];
  const owned = (url: string) => ownsSourcePage(url, domains, exclusions);
  const pages = rows
    .map((r) => r.data)
    .filter((p) => owned(p.url) && (!p.canonical || owned(p.canonical)));
  return {
    pages,
    owned,
    crawledAt: rows[0]?.finished
      ? new Date(rows[0].finished).toISOString()
      : null,
    truncated: rows[0]?.truncated ?? false,
  };
}

async function performance(tx: Tx, { workspaceId, projectId, country }: Scope) {
  const { rows } = await tx.execute<Search & { through: string }>(sql`
  with linked as (
    select l.*,coalesce((select max(date) from search_daily where link_id=l.id and published
      and report='totals' and date between l.date_to-5 and l.date_to),l.date_to) as through
    from property_links l where l.workspace_id=${workspaceId} and l.project_id=${projectId} and l.service='search'
      and l.unlinked_at is null and pedicule.google_connection_error(l.id) is null and l.date_to>=current_date-35
  ), eligible as (
    select id,through,pairs_from<=through-27 and pairs_to>=through and not limited
      and (pairs_limited_through is null or pairs_limited_through<through-27)
      and (select count(distinct date) from search_daily where link_id=l.id and published
        and report='totals' and date between l.through-27 and l.through)=28 as complete from linked l
  )
  select d.key as query,regexp_replace(d.source,'[?#].*$','') as page,l.through::text as through,
    coalesce(l.complete,false) as complete,
    count(distinct d.date)::int as days,sum(d.clicks)::int as clicks,sum(d.impressions)::int as impressions,
    sum(d.position*d.impressions)/nullif(sum(d.impressions) filter(where d.position is not null),0) as position
  from eligible l join search_daily d on d.link_id=l.id
  where d.published and d.report='pairs' and d.country=${keywordLocations[country].country}
    and d.date between l.through-27 and l.through and d.impressions>0
  group by 1,2,3,4 order by impressions desc,query,page limit 250`);
  return rows;
}

export function discoverOpportunities(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope & { country?: KeywordCountry },
): Promise<OpportunityReport> {
  const { workspaceId, projectId } = scope;
  return tenant(database, actor).scoped(
    workspaceId,
    projectId,
    "read",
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
      const country = scope.country ?? (await market(tx, scope));
      return (await opportunityData(tx, { ...scope, country })).report;
    },
  );
}

export async function discoveryInputs(tx: Tx, scope: Scope) {
  const { workspaceId, projectId, country } = scope;
  const research = await savedResearch(tx, { workspaceId, projectId }, country);
  const { domain, researchedAt, seeds, competitors } = research;
  const site = await website(tx, scope, domain);
  const search = (await performance(tx, scope)).filter((s) =>
    site.owned(s.page),
  );
  const questions = await opportunitySignals(tx, scope);
  const keywords: KeywordResearch["keywords"] = [...research.keywords];
  const additional = search
    .filter((row) => row.complete && expansion(row.query, row))
    .map((row) => ({ keyword: row.query, source: "Search Console" }));
  for (const { keyword, source } of [...seeds, ...additional]) {
    if (
      source === "Search Console" &&
      !keywords.some((k) => k.keyword === keyword)
    )
      keywords.push({
        keyword,
        source,
        volume: null,
        difficulty: null,
        intent: null,
        position: null,
        checkedAt: null,
        results: [],
        history: [],
      });
  }
  const rating = research.strength?.rating ?? null;
  const policy = research.automated
    ? { thresholds: keywordThresholds(keywords, rating) }
    : {};
  const topics = planTopics({
    questions,
    keywords,
    search,
    pages: site.pages,
    domain,
    competitors,
    rating,
    ...policy,
    truncated: site.truncated,
    year: new Date().getUTCFullYear(),
  });
  const report: OpportunityReport = {
    country,
    domain,
    rating,
    ...policy,
    crawledAt: site.crawledAt,
    pages: site.pages.length,
    researchedAt,
    searchThrough: search[0]?.through ?? null,
    questionCount: questions.length,
    keywordCount: research.keywords.length,
    topics,
  };
  return { report, pages: site.pages, truncated: site.truncated };
}

export async function opportunityData(tx: Tx, scope: Scope) {
  const inputs = await discoveryInputs(tx, scope);
  const review = await readDiscovery(tx, scope);
  if (review && review !== "pending" && inputs.report.thresholds) {
    const { topics, rating } = inputs.report;
    inputs.report.thresholds = matchingThresholds(
      topics.flatMap((t) => t.keywords),
      rating,
      reviewedSearches(topics, review.choices).excluded,
      review.language,
    );
  }
  if (review)
    inputs.report.topics = applyDiscovery(
      inputs.report,
      inputs.pages,
      inputs.truncated,
      review,
    );
  return inputs;
}
