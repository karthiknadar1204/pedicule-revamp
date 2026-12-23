import {
  canonicalPage,
  type CurrentUser,
  type GoogleLink,
  type GoogleTraffic,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { readGoogleLinks } from "./google-service";
import { matches, type ProviderScope } from "./provider-targets";
import { reportSnapshots } from "./report-schema";
import { sourceData } from "./source-report";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";

type Window = { from: string; to: string; snapshotId: string };
type Search = NonNullable<GoogleTraffic["search"]>;
type Analytics = NonNullable<GoogleTraffic["analytics"]>;
type Page = GoogleTraffic["pages"][number];
const limit = 500;

async function searchRows(
  tx: Tx,
  scope: ProviderScope,
  link: GoogleLink,
  period: Window,
) {
  const result = await tx.execute<Search & { report: string; key: string }>(sql`
    with grouped as (
      select report,key,sum(clicks)::float8 as clicks,sum(impressions)::float8 as impressions,
        sum(clicks)::float8/nullif(sum(impressions),0) as ctr,
        sum(position*impressions)/nullif(sum(impressions) filter (where position is not null),0) as position
      from search_daily where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
        and link_id=${link.id} and published and date between ${period.from} and ${period.to}
        and report in ('totals','pages','queries')
      group by report,key
    )
    select * from (
      select *,row_number() over(partition by report order by clicks desc, impressions desc,key) as rank
      from grouped
    ) ranked where rank<=${limit + 1} order by report,rank
  `);
  return result.rows;
}

async function analyticsRows(
  tx: Tx,
  scope: ProviderScope,
  link: GoogleLink,
  period: Window,
) {
  const result = await tx.execute<
    Analytics & { key: string | null; source: string | null }
  >(sql`
    with grouped as (
      select key,source,sum(sessions)::float8 as sessions,sum(key_events) as "keyEvents",
        sum(signups) as signups,sum(purchases) as purchases
      from (
        select key, regexp_replace(source,'[?#].*$','') as source, sessions,key_events,signups,purchases
        from analytics_daily where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
          and link_id=${link.id} and published and date between ${period.from} and ${period.to}
      ) as traffic
      group by grouping sets ((key),(source),()) having count(*)>0
    )
    select * from (
      select *, row_number() over(partition by key is null,source is null order by sessions desc,key,source) as rank
      from grouped
    ) ranked where rank<=${limit + 1} order by rank
  `);
  return result.rows;
}

function pagePath(value: string) {
  const page = (canonicalPage(value) ?? value).split(/[?#]/, 1)[0]!;
  const url = URL.parse(page);
  if (!url) return page || "(not set)";
  if (!["https:", "http:"].includes(url.protocol)) return "(not set)";
  return url.origin + (url.pathname.replace(/\/+$/, "") || "/");
}

function landingPage(key: string, siteUrl: string | null) {
  const origin = siteUrl && URL.parse(siteUrl)?.origin;
  if (
    !origin ||
    !key.startsWith("/") ||
    key.startsWith("//") ||
    key.includes("\\")
  )
    return pagePath(key);
  return pagePath(origin + key);
}

function mergeSearch(page: Page, values: Search) {
  const previous = page.impressions ?? 0;
  const total = previous + values.impressions;
  page.clicks = (page.clicks ?? 0) + values.clicks;
  page.ctr = total ? page.clicks / total : null;
  page.position =
    total && values.position !== null && (!previous || page.position !== null)
      ? ((page.position ?? 0) * previous +
          values.position * values.impressions) /
        total
      : null;
  page.impressions = total;
}

export function googleReport(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
  period: Window,
): Promise<GoogleTraffic> {
  const scope = { workspaceId, projectId };
  return tenant(database, actor).scoped(
    workspaceId,
    projectId,
    "read",
    async (tx, role) => {
      authorize(role, "reports.read");
      const [row] = await tx
        .select({ report: reportSnapshots.report })
        .from(reportSnapshots)
        .where(
          and(
            matches(scope, reportSnapshots),
            eq(reportSnapshots.id, period.snapshotId),
          ),
        );
      const { from, to } = required(row).report.filters;
      if (period.from !== from || period.to !== to)
        throw new WorkspaceError(400, "INVALID_INPUT");
      const links = await readGoogleLinks(tx, workspaceId, projectId);
      const result: GoogleTraffic = {
        links,
        from,
        to,
        search: null,
        analytics: null,
        queries: [],
        sources: [],
        pages: [],
        truncated: false,
      };
      const pages = new Map<string, Page>();
      function find(page: string): Page {
        const existing = pages.get(page);
        if (existing) return existing;
        const entry: Page = {
          page,
          citations: 0,
          assistants: [],
          clicks: null,
          impressions: null,
          ctr: null,
          position: null,
          sessions: null,
          keyEvents: null,
          signups: null,
          purchases: null,
        };
        pages.set(page, entry);
        return entry;
      }
      const evidence = await sourceData(tx, scope, period.snapshotId);
      const seen = new Set<string>();
      for (const citation of evidence.citations) {
        if (!citation.owned) continue;
        const page = pagePath(citation.page);
        const key = citation.answerId + " " + page;
        if (seen.has(key)) continue;
        seen.add(key);
        const entry = find(page);
        entry.citations++;
        if (!entry.assistants.includes(citation.assistant))
          entry.assistants.push(citation.assistant);
      }
      const search = links.find((l) => l.property.service === "search");
      if (search?.lastSyncedAt) {
        const rows = await searchRows(tx, scope, search, period);
        for (const {
          report,
          key,
          clicks,
          impressions,
          ctr,
          position,
        } of rows) {
          const values = { clicks, impressions, ctr, position };
          if (report === "totals") result.search = values;
          if (report === "queries")
            result.queries.push({ query: key, ...values });
          if (report === "pages") mergeSearch(find(pagePath(key)), values);
        }
      }
      const analytics = links.find((l) => l.property.service === "analytics");
      if (analytics?.lastSyncedAt) {
        const rows = await analyticsRows(tx, scope, analytics, period);
        for (const {
          key,
          source,
          sessions,
          keyEvents,
          signups,
          purchases,
        } of rows) {
          const values = { sessions, keyEvents, signups, purchases };
          if (source !== null)
            result.sources.push({ source: source || "(not set)", ...values });
          else if (key === null) result.analytics = values;
          else {
            const entry = find(landingPage(key, analytics.property.siteUrl));
            entry.sessions = (entry.sessions ?? 0) + sessions;
            entry.keyEvents = (entry.keyEvents ?? 0) + keyEvents;
            entry.signups = (entry.signups ?? 0) + signups;
            entry.purchases = (entry.purchases ?? 0) + purchases;
          }
        }
      }
      result.truncated =
        pages.size > limit ||
        result.queries.length > limit ||
        result.sources.length > limit;
      result.queries = result.queries.slice(0, limit);
      result.sources = result.sources.slice(0, limit);
      result.pages = [...pages.values()]
        .sort(
          (a, b) =>
            b.citations - a.citations ||
            (b.sessions ?? 0) - (a.sessions ?? 0) ||
            (b.clicks ?? 0) - (a.clicks ?? 0) ||
            a.page.localeCompare(b.page),
        )
        .slice(0, limit);
      return result;
    },
  );
}
