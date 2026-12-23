import type {
  CurrentUser,
  GoogleLink,
  SearchFilters,
  SearchIntelligence,
  SearchMetrics,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { propertyLinks, searchInspections } from "./google-schema";
import { readGoogleLinks } from "./google-service";
import { matches, type ProviderScope } from "./provider-targets";
import { siteProfiles } from "./site-schema";
import { projects } from "./workspace-schema";
import { authorize, required, tenant, type Tx } from "./tenant";
import { opportunities } from "./search-opportunities";

type History = SearchIntelligence["pairs"][number]["history"];
type Dates = Pick<
  SearchIntelligence,
  "from" | "to" | "previousFrom" | "previousTo"
>;
const limit = 250;

function period(to: string): Dates {
  const earlier = (days: number) =>
    new Date(Date.parse(to) - days * 86400000).toISOString().slice(0, 10);
  return {
    from: earlier(27),
    to,
    previousFrom: earlier(55),
    previousTo: earlier(28),
  };
}

function metrics(history: History): SearchMetrics {
  let impressions = 0,
    clicks = 0,
    weight = 0,
    weighted = 0,
    days = 0;
  for (const day of history) {
    clicks += day.clicks;
    impressions += day.impressions;
    if (day.impressions > 0) days++;
    if (day.position === null) continue;
    weight += day.impressions;
    weighted += day.position * day.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : null,
    position: weight ? weighted / weight : null,
    days,
  };
}

async function performanceRows(
  tx: Tx,
  link: GoogleLink,
  dates: Dates,
  filters: SearchFilters,
) {
  const { country, device } = filters;
  const segmented = Boolean(country || device);
  const report = segmented
    ? sql`case grouping(query,page) when 3 then 'totals' when 2 then 'pages'
        when 1 then 'queries' else 'pairs' end`
    : sql`report`;
  const groups = segmented
    ? sql`grouping sets ((query,page),(query),(page),())`
    : sql`report,query,page`;
  const result = await tx.execute<{
    report: "totals" | "pages" | "queries" | "pairs";
    query: string;
    page: string;
    history: History;
    truncated: boolean;
  }>(sql`
    with observed as (
      select report, date, clicks, impressions, position,
        case when report='pages' then '' else key end as query,
        regexp_replace(case when report='pages' then key else source end, '[?#].*$', '') as page
      from search_daily
      where link_id=${link.id} and published and date between ${dates.previousFrom} and ${dates.to}
        ${segmented ? sql`and report='pairs'` : sql``}
        ${country ? sql`and country=${country}` : sql``}
        ${device ? sql`and device=${device}` : sql``}
    ), daily as (
      select ${report} as report, coalesce(query,'') as query, coalesce(page,'') as page,date,
        sum(clicks)::float8 as clicks, sum(impressions)::float8 as impressions,
        sum(position*impressions)/nullif(sum(impressions) filter(where position is not null),0) as position
      from observed group by date,${groups}
    ), ranked as (
      select report,query,page,row_number() over(partition by report
        order by sum(impressions) filter(where date>=${dates.from}) desc nulls last,
        sum(impressions) desc, query,page) as rank
      from daily group by report,query,page
    )
    select report,query,page,rank>${limit} as truncated,
      jsonb_agg(jsonb_build_object('date',date,'clicks',clicks,'impressions',impressions,'position',position) order by date) as history
    from daily join ranked using(report,query,page) where rank<=${limit + 1}
    group by report,query,page,rank order by report,rank`);
  return result.rows;
}

async function inspectedPages(tx: Tx, scope: ProviderScope, linkId: string) {
  const rows = await tx
    .select()
    .from(searchInspections)
    .where(
      and(
        matches(scope, searchInspections),
        eq(searchInspections.linkId, linkId),
      ),
    )
    .orderBy(desc(searchInspections.checkedAt), searchInspections.page)
    .limit(limit + 1);
  const seen = new Set<string>();
  return rows.flatMap(
    ({ page, verdict, coverage, lastCrawledAt, checkedAt, error }) => {
      const path = page.split(/[?#]/, 1)[0]!;
      if (seen.has(path)) return [];
      seen.add(path);
      return [
        {
          page: path,
          verdict,
          coverage,
          lastCrawledAt: lastCrawledAt?.toISOString() ?? null,
          checkedAt: checkedAt.toISOString(),
          error,
        },
      ];
    },
  );
}

export function searchReport(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
  filters: SearchFilters,
): Promise<SearchIntelligence> {
  const scope = { workspaceId, projectId };
  return tenant(database, actor).scoped(
    workspaceId,
    projectId,
    "read",
    async (tx, role) => {
      authorize(role, "reports.read");
      const [project] = await tx
        .select({ hostname: siteProfiles.hostname })
        .from(projects)
        .leftJoin(siteProfiles, matches(scope, siteProfiles))
        .where(
          and(
            eq(projects.workspaceId, workspaceId),
            eq(projects.id, projectId),
          ),
        );
      const { hostname } = required(project);
      const links = await readGoogleLinks(tx, workspaceId, projectId);
      const link = links.find((l) => l.property.service === "search") ?? null;
      const result: SearchIntelligence = {
        link,
        ...period(link?.to ?? new Date().toISOString().slice(0, 10)),
        historyDays: 0,
        partial: true,
        comparable: false,
        truncated: false,
        countries: [],
        devices: [],
        metrics: metrics([]),
        previous: null,
        pairs: [],
        queries: [],
        pages: [],
        inspections: [],
        opportunities: [],
      };
      if (!link?.to) return result;
      const [row] = await tx
        .select({
          from: propertyLinks.pairsFrom,
          to: propertyLinks.pairsTo,
          limited: propertyLinks.pairsLimitedThrough,
          dates: sql<
            string[]
          >`array(select date::text from search_daily where link_id=${link.id} and published and report='totals'
        and date between ${link.to}::date-62 and ${link.to} order by date desc)`,
        })
        .from(propertyLinks)
        .where(eq(propertyLinks.id, link.id));
      const coverage = required(row);
      const latest = coverage.dates[0];
      const dates = period(
        latest && Date.parse(link.to) - Date.parse(latest) <= 5 * 86400000
          ? latest
          : link.to,
      );
      Object.assign(result, dates);
      result.historyDays = coverage.dates.filter(
        (date) => date >= dates.previousFrom && date <= dates.to,
      ).length;
      const complete = (start: string, days: number) =>
        Boolean(
          coverage.from &&
          coverage.from <= start &&
          coverage.to &&
          coverage.to >= dates.to &&
          (!coverage.limited || coverage.limited < start) &&
          !link.limited &&
          link.status !== "failed" &&
          coverage.dates.filter((date) => date >= start && date <= dates.to)
            .length === days,
        );
      result.partial = !complete(dates.from, 28);
      result.comparable = complete(dates.previousFrom, 56);
      const facets = await tx.execute<{ country: string; device: string }>(sql`
      select distinct country,device from search_daily where published and link_id=${link.id}
      and report='pairs' and date between ${dates.previousFrom} and ${dates.to}`);
      result.countries = [...new Set(facets.rows.map((r) => r.country))].sort();
      result.devices = [...new Set(facets.rows.map((r) => r.device))].sort();
      const inspections = await inspectedPages(tx, scope, link.id);
      result.inspections = inspections.slice(0, limit);
      result.truncated = inspections.length > limit;
      const rows = await performanceRows(tx, link, dates, filters);
      for (const { report, page, query, history, truncated } of rows) {
        if (truncated) {
          result.truncated = true;
          continue;
        }
        const current = metrics(history.filter((d) => d.date >= dates.from));
        const previous = result.comparable
          ? metrics(history.filter((d) => d.date < dates.from))
          : null;
        if (report === "totals") {
          result.metrics = current;
          result.previous = previous;
        } else if (current.days || previous?.days) {
          if (report === "pages")
            result.pages.push({ page, current, previous });
          if (report === "queries")
            result.queries.push({ query, current, previous });
          if (report === "pairs")
            result.pairs.push({ page, query, current, previous, history });
        }
      }
      if (hostname && !result.partial)
        result.opportunities = opportunities(result, hostname);
      return result;
    },
  );
}
