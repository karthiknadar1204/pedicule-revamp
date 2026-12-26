import type {
  GoogleLink,
  SearchArticle,
  SearchFilters,
  SearchIntelligence,
  SearchUpdate,
} from "@repo/contracts";
import { and, eq, isNull, sql } from "drizzle-orm";
import { propertyLinks, searchDaily } from "./google-schema";
import { topics } from "./library-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { earlier, fold, pageKey } from "./search-history";
import {
  analyzeSearch,
  searchPeriod,
  type SearchRow,
} from "./search-intelligence";
import { required, type Tx } from "./tenant";

const displayLimit = 250;
const dailyQueryLimit = 100;

async function contentState(
  tx: Tx,
  scope: ProviderScope,
  articles: SearchArticle[],
) {
  const decisions = await tx.execute<{
    page: string | null;
    status: SearchUpdate["status"];
    updated: string;
    scheduled: boolean;
  }>(sql`
    select p.data->>'destination' as page,
      case when p.status='dismissed' then 'rejected'
        when d.published_at is not null or a.status in ('closed','tracking','verified') then 'completed'
        when a.id is not null then 'active' else 'pending' end as status,
      coalesce(d.published_at,review.decided_at,a.accepted_at,b.analyzed_at)::text as updated,
      a.due_date is not null as scheduled
    from proposals p join detection_passes b on b.id=p.pass_id
    left join actions a on a.proposal_id=p.id and a.status<>'returned'
    left join lateral (
      select max(published_at) as published_at from deployments where action_id=a.id
    ) d on true
    left join lateral (
      select max(created_at) as decided_at from audit_events
      where workspace_id=p.workspace_id and project_id=p.project_id
        and action='insight.review' and right(subject,36)=p.id::text
    ) review on p.status='dismissed'
    where p.workspace_id=${scope.workspaceId} and p.project_id=${scope.projectId}
      and p.status<>'duplicate' and exists (
        select 1 from findings f where f.proposal_id=p.id and f.pass_id=p.evidence_pass_id
        and f.data->>'rule'='seo_content'
      )`);
  const known = new Map(articles.map((a) => [pageKey(a.page), a.keyword]));
  const updates: SearchUpdate[] = [];
  let queued = 0,
    scheduled = false;
  for (const row of decisions.rows) {
    const key = row.page && pageKey(row.page);
    if (row.page && key && known.has(key)) {
      updates.push({
        page: row.page,
        keyword: known.get(key) ?? null,
        status: row.status,
        updatedAt: row.updated,
      });
    } else if (row.status === "active") {
      if (row.scheduled) scheduled = true;
      else queued++;
    }
  }
  return { updates, queued, scheduled };
}

async function loadRows(
  tx: Tx,
  linkId: string,
  dates: ReturnType<typeof searchPeriod>,
  filters: SearchFilters,
  tracked: string[],
  signalStart: string,
) {
  const { country, device } = filters;
  const segmented = !!(country || device);
  const dimensions = sql`
    ${country ? sql`and country=${country}` : sql``}
    ${device ? sql`and device=${device}` : sql``}`;
  const report = segmented
    ? sql`case grouping(query,page) when 3 then 'totals' when 2 then 'pages'
        when 1 then 'queries' else 'pairs' end`
    : sql`report`;
  const groups = segmented
    ? sql`grouping sets ((query,page),(query),(page),())`
    : sql`report,query,page`;
  const weighted = sql`
    sum(clicks)::float8 as clicks, sum(impressions)::float8 as impressions,
    sum(position*impressions)/nullif(sum(impressions) filter(where position is not null),0) as position`;
  const history = sql`jsonb_agg(jsonb_build_object('date',date,'clicks',clicks,
      'impressions',impressions,'position',position) order by date) as history`;
  const start =
    dates.previousFrom < signalStart ? dates.previousFrom : signalStart;
  const result = await tx.execute<SearchRow & { signal: boolean }>(sql`
    with observed as (
      select report, date, clicks, impressions, position,
        case when report='pages' then '' else lower(btrim(key)) end as query,
        regexp_replace(case when report='pages' then key else source end, '[?#].*$', '') as page
      from search_daily where link_id=${linkId} and published
        and date between ${start} and ${dates.to}
        and ${segmented ? sql`report='pairs'` : sql`report<>'hours'`} ${dimensions}
    ), daily as (
      select ${report} as report, coalesce(query,'') as query, coalesce(page,'') as page,date,${weighted}
      from observed group by date,${groups}
    ), ranked as (
      select report,query,page,row_number() over(partition by report
        order by sum(impressions) filter(where date>=${dates.from}) desc nulls last,
        sum(impressions) desc,query,page) as rank
      from daily group by report,query,page
    ), recent as (
      select *, row_number() over(partition by date order by clicks desc, impressions desc, query) as daily_rank
      from daily where report='queries' and date>=${signalStart}
    )
    select false as signal,report,query,page,rank>${displayLimit} as truncated,${history}
    from daily join ranked using(report,query,page) where rank<=${displayLimit + 1}
    group by report,query,page,rank
    union all
    select true,'queries',query,'',false,${history}
    from recent where daily_rank<=${dailyQueryLimit} group by query`);
  const ranks = tracked.length
    ? await tx.execute<Pick<SearchRow, "query" | "history">>(sql`
    with daily as (
      select lower(btrim(key)) as query,date,${weighted}
      from search_daily where link_id=${linkId} and published and report=${segmented ? "pairs" : "queries"}
        and date<=${dates.to} and lower(btrim(key))=any(${sql.param(tracked.map(fold))}::text[])
        ${dimensions}
      group by lower(btrim(key)),date
    )
    select query,${history} from daily group by query`)
    : null;
  return {
    rows: result.rows.filter((row) => !row.signal),
    signalRows: result.rows.filter((row) => row.signal),
    rankRows: ranks?.rows ?? [],
  };
}

async function searchKeywords(
  tx: Tx,
  linkId: string,
  articles: SearchArticle[],
  from: string,
  to: string,
  filters: SearchFilters,
) {
  const path = (page: string) => pageKey(page)?.replace(/\/$/, "");
  const missing = articles.flatMap((a) => {
    const key = path(a.page);
    return !a.keyword && key ? [key] : [];
  });
  if (!missing.length) return articles;
  const result = await tx.execute<{ path: string; query: string }>(sql`
    with pairs as (
      select lower(rtrim(regexp_replace(regexp_replace(source,'[?#].*$',''),'^https?://(www[.])?','','i'),'/')) as path,
        lower(btrim(key)) as query,impressions,clicks from search_daily
      where published and link_id=${linkId} and report='pairs'
        and source ~* '^https?://' and date between ${from} and ${to}
        and impressions>0 and not provisional
        ${filters.country ? sql`and country=${filters.country}` : sql``}
        ${filters.device ? sql`and device=${filters.device}` : sql``}
    )
    select distinct on(path) path,query from pairs
    where path=any(${sql.param(missing)}::text[]) group by path,query
    order by path,sum(impressions) desc,sum(clicks) desc,query`);
  const terms = new Map(result.rows.map((row) => [row.path, row.query]));
  return articles.map((a) => ({
    ...a,
    keyword: a.keyword ?? terms.get(path(a.page) ?? "") ?? null,
  }));
}

export async function loadSearch(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  link: GoogleLink | null,
  filters: SearchFilters,
  articles: SearchArticle[],
  now: string,
  rollingImpressions: number,
): Promise<SearchIntelligence> {
  const names = await tx
    .select({ name: topics.name })
    .from(topics)
    .where(matches(scope, topics))
    .orderBy(topics.name);
  const trackedTerms = (list: SearchArticle[]) => [
    ...new Set([
      ...names.map((t) => t.name),
      ...list.flatMap((a) => (a.keyword ? [a.keyword] : [])),
    ]),
  ];
  const common = {
    site,
    link,
    filters,
    now,
    rollingImpressions,
  };
  if (!link)
    return analyzeSearch({
      ...common,
      articles,
      tracked: trackedTerms(articles),
      ...(await contentState(tx, scope, articles)),
      dates: searchPeriod(now.slice(0, 10), filters),
      rows: [],
      countries: [],
      devices: [],
      provisionalFrom: null,
      limited: false,
    });
  const [record] = await tx
    .select({
      connectedAt: propertyLinks.createdAt,
      from: propertyLinks.pairsFrom,
      to: propertyLinks.pairsTo,
      limited: propertyLinks.pairsLimitedThrough,
    })
    .from(propertyLinks)
    .where(
      and(
        matches(scope, propertyLinks),
        eq(propertyLinks.id, link.id),
        eq(propertyLinks.service, "search"),
        isNull(propertyLinks.unlinkedAt),
      ),
    );
  const coverage = required(record);
  const allDays = await tx
    .select({
      date: searchDaily.date,
      clicks: searchDaily.clicks,
      impressions: searchDaily.impressions,
      provisional: searchDaily.provisional,
    })
    .from(searchDaily)
    .where(
      and(
        eq(searchDaily.linkId, link.id),
        eq(searchDaily.published, true),
        eq(searchDaily.report, "totals"),
      ),
    )
    .orderBy(searchDaily.date);
  const through = link.to ?? now.slice(0, 10);
  const final = allDays.filter((row) => !row.provisional).at(-1)?.date;
  const dates = searchPeriod(
    final && final >= earlier(through, 5) ? final : through,
    filters,
  );
  const facets = await tx.execute<{ country: string; device: string }>(sql`
    select distinct country,device from search_daily where published and link_id=${link.id}
      and report='pairs' and date between ${dates.previousFrom} and ${dates.to}`);
  const provisionalFrom =
    allDays.find(
      (d) =>
        d.provisional && d.date >= dates.previousFrom && d.date <= dates.to,
    )?.date ?? null;
  const limitedSince = (start: string) =>
    !coverage.from ||
    coverage.from > start ||
    !coverage.to ||
    coverage.to < dates.to ||
    !!(coverage.limited && coverage.limited >= start);
  const reported = allDays.filter((row) => row.date <= dates.to);
  const signalStart =
    reported.at(-28)?.date ?? reported[0]?.date ?? earlier(dates.to, 27);
  const resolved = await searchKeywords(
    tx,
    link.id,
    articles,
    reported.at(-14)?.date ?? signalStart,
    dates.to,
    filters,
  );
  const tracked = trackedTerms(resolved);
  const rows = await loadRows(
    tx,
    link.id,
    dates,
    filters,
    tracked,
    signalStart,
  );
  return analyzeSearch({
    ...common,
    ...rows,
    articles: resolved,
    tracked,
    ...(await contentState(tx, scope, resolved)),
    dates,
    allDays,
    provisionalFrom,
    countries: [...new Set(facets.rows.map((row) => row.country))].sort(),
    devices: [...new Set(facets.rows.map((row) => row.device))].sort(),
    connectedAt: coverage.connectedAt.toISOString(),
    limited: limitedSince(dates.from),
    previousLimited: limitedSince(dates.previousFrom),
  });
}
