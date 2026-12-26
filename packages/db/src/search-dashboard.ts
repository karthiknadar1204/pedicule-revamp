import {
  can,
  googleMatch,
  setupProperty,
  type CurrentUser,
  type CrawlPage,
  type GoogleLink,
  type SearchFilters,
  type SearchDashboard,
  type SearchArticle,
  type SearchRolling,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { propertyLinks } from "./google-schema";
import { readGoogleLinks } from "./google-service";
import { matches, type ProviderScope } from "./provider-targets";
import { projects } from "./workspace-schema";
import { siteProfiles } from "./site-schema";
import { inventories } from "./inventory-schema";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { day, pageKey, sitePage } from "./search-history";
import { loadSearch } from "./search-report";

type Hours = SearchDashboard["hours"];
type Connection = Awaited<ReturnType<typeof context>>;
async function context(tx: Tx, scope: ProviderScope) {
  const [site] = await tx
    .select({
      url: siteProfiles.url,
      verified: sql<boolean>`pedicule.host_verified(${scope.workspaceId},${scope.projectId},${siteProfiles.hostname})`,
    })
    .from(siteProfiles)
    .where(matches(scope, siteProfiles));
  if (!site) {
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.workspaceId, scope.workspaceId),
          eq(projects.id, scope.projectId),
        ),
      );
    required(project);
    return {
      link: null,
      verified: false,
      url: "",
      articles: [],
      indexing: null,
      requested: {},
    };
  }
  const { url, verified } = site;
  const links = await readGoogleLinks(tx, scope.workspaceId, scope.projectId);
  const link =
    links.find(
      (l) => l.property.service === "search" && setupProperty(url, l.property),
    ) ?? null;
  const [record] = link
    ? await tx
        .select({ indexing: propertyLinks.indexing })
        .from(propertyLinks)
        .where(
          and(matches(scope, propertyLinks), eq(propertyLinks.id, link.id)),
        )
    : [];
  const indexing = record?.indexing?.state ?? null;
  const requested = record?.indexing?.requested ?? {};
  const pages = verified
    ? await tx.execute<
        Pick<CrawlPage, "url" | "published" | "title" | "h1">
      >(sql`
    select p->>'url' as url,p->>'title' as title,p->>'h1' as h1,p->>'published' as published
    from ${inventories} i join site_profiles s using (workspace_id,project_id)
    cross join lateral jsonb_array_elements(i.snapshot->'pages') p
    where i.workspace_id=${scope.workspaceId} and i.project_id=${scope.projectId} and i.url=s.url and i.exclusions=s.exclusions
    and i.snapshot->>'source' is distinct from 'repo' and (p->>'exact')::boolean and p->>'purpose'='article'
  `)
    : null;
  const articles: SearchArticle[] = (pages?.rows ?? [])
    .filter((p) => sitePage(p.url, url))
    .map((p) => ({
      page: p.url,
      title: p.title ?? p.h1,
      keyword: null,
      publishedAt:
        p.published && Number.isFinite(Date.parse(p.published))
          ? new Date(p.published).toISOString()
          : null,
      indexedAt:
        indexing?.pages.find((s) => pageKey(s.page) === pageKey(p.url))
          ?.indexedAt ?? null,
    }));
  return { link, verified, url, articles, indexing, requested };
}

export function pendingRequests(
  {
    articles,
    link,
    requested,
  }: Pick<Connection, "articles" | "link" | "requested">,
  now: number,
) {
  if (!link || link.error === "forbidden" || link.error === "reconnect")
    return [];
  return articles.flatMap(({ page, indexedAt, publishedAt }) => {
    if (
      !publishedAt ||
      requested[page] ||
      indexedAt ||
      !googleMatch(page, link.property)
    )
      return [];
    const age = now - Date.parse(publishedAt);
    if (!Number.isFinite(age) || age < 0 || age > 7 * day) return [];
    const query = new URLSearchParams({
      resource_id: link.property.id,
      id: page,
    });
    return [
      {
        page,
        inspect: "https://search.google.com/search-console/inspect?" + query,
      },
    ];
  });
}

async function hoursFor(tx: Tx, link: GoogleLink, now: number) {
  const result = await tx.execute<Hours[number]>(sql`
  select key as at,clicks::float8 as clicks,impressions::float8 as impressions,provisional
  from search_daily where link_id=${link.id} and published and report='hours'
  and date >= ${new Date(now - 14 * day).toISOString().slice(0, 10)} order by key::timestamptz
 `);
  return result.rows;
}

export function searchService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  const { scoped } = tenant(database, actor);
  const { workspaceId, projectId } = scope;
  function dashboard(
    filters: SearchFilters,
    rolling24: (hours: Hours, now: number) => SearchRolling,
  ): Promise<SearchDashboard> {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      const state = await context(tx, scope);
      const { link, url, indexing, requested, articles } = state;
      const now = Date.now();
      const hours =
        link && !filters.country && !filters.device
          ? await hoursFor(tx, link, now)
          : [];
      const rolling = hours.length ? rolling24(hours, now) : null;
      const report = await loadSearch(
        tx,
        scope,
        url,
        link,
        filters,
        articles,
        new Date(now).toISOString(),
        rolling?.current.impressions ?? 0,
      );
      return {
        report: url ? report : { ...report, road: null },
        manage: can(role, "connections.manage"),
        rolling,
        hours,
        indexing,
        requested,
        articles,
        requests: pendingRequests(state, now),
      };
    });
  }
  function active(page: string | null) {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "connections.manage");
      const { url, link, articles } = await context(tx, scope);
      if (!link || link.error === "forbidden" || link.error === "reconnect")
        throw new WorkspaceError(409, "GOOGLE_RECONNECT");
      if (
        page !== null &&
        (!sitePage(page, url) || !googleMatch(page, link.property))
      )
        throw new WorkspaceError(400, "INVALID_INPUT");
      const article = articles.find(
        (a) => page && pageKey(a.page) === pageKey(page),
      );
      return { link, published: article?.publishedAt ?? null };
    });
  }
  function mark(linkId: string, page: string) {
    return scoped(workspaceId, projectId, "write", async (tx, role) => {
      authorize(role, "connections.manage");
      const state = await context(tx, scope);
      if (
        state.link?.id !== linkId ||
        !pendingRequests(state, Date.now()).some((r) => r.page === page)
      )
        throw new WorkspaceError(409, "INDEX_REQUEST_UNAVAILABLE");
      const { rows } = await tx.execute<{ ok: boolean }>(
        sql`select pedicule.note_index_request(${linkId},${page}) as ok`,
      );
      if (!rows[0]?.ok)
        throw new WorkspaceError(409, "INDEX_REQUEST_UNAVAILABLE");
    });
  }
  return { dashboard, active, mark };
}
export { context as searchContext };
