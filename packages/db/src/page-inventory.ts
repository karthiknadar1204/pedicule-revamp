import {
  canonicalPage,
  normalizeWebsite,
  ownsSourcePage,
  sourceDomain,
  type PageAudit,
  type SourcePage,
  type SourceReport,
} from "@repo/contracts";
import { desc, eq, sql } from "drizzle-orm";
import { competitors } from "./library-schema";
import { pages, sourceReviews } from "./page-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { projectDomains, siteProfiles, siteReads } from "./site-schema";
import { ownedSourcePages } from "./source-report";
import { required, type Tx } from "./tenant";
import { projects } from "./workspace-schema";

type Inspection = {
  url: string;
  id: string;
  market: string;
  snapshotId: string;
  status: SourcePage["status"];
  audit: PageAudit | null;
};

async function inspectionHistory(tx: Tx, scope: ProviderScope) {
  const { rows } = await tx.execute<Inspection>(sql`
    select i.input->>'url' as url,i.task_id as id,i.market,i.snapshot_id as "snapshotId",t.status,
      v.data || jsonb_build_object(
        'checks',array(select f.data from audit_findings f where f.version_id=v.id order by f.position),
        'redirects',array(select r.data from redirects r where r.version_id=v.id order by r.position)
      ) as audit
    from page_inspections i join tasks t on t.id=i.task_id
    left join page_versions v on v.id=i.task_id
    where i.workspace_id=${scope.workspaceId} and i.project_id=${scope.projectId}
    order by i.created_at desc,i.task_id
  `);
  return rows;
}

export async function pageInventory(
  tx: Tx,
  scope: ProviderScope,
  report: SourceReport,
) {
  const [project] = await tx
    .select({ createdAt: projects.createdAt, name: projects.name })
    .from(projects)
    .where(eq(projects.id, scope.projectId));
  const created = required(project).createdAt.toISOString();
  const [site] = await tx
    .select()
    .from(siteProfiles)
    .where(matches(scope, siteProfiles));
  const market = site?.market || "Unspecified";
  const company = site?.company || report.company || required(project).name;
  const hosts = await tx
    .select()
    .from(projectDomains)
    .where(matches(scope, projectDomains));
  const domains = new Set(hosts.map((h) => sourceDomain(h.hostname)));
  const rivals = await tx
    .select()
    .from(competitors)
    .where(matches(scope, competitors));
  const rivalsByHost = new Map<string, string | null>();
  for (const { name, data } of rivals) {
    if (!data.confirmed) continue;
    for (const domain of data.domains) {
      const key = sourceDomain(domain);
      const prior = rivalsByHost.get(key);
      rivalsByHost.set(
        key,
        prior === undefined || prior === name ? name : null,
      );
    }
  }

  const inventory = new Map<string, SourcePage>();
  function add(
    raw: string | null,
    origin: string,
    firstSeen: string,
    country: string,
    ownedOnly: boolean,
  ) {
    const url = raw && canonicalPage(raw);
    if (!url || !normalizeWebsite(url)) return;
    const host = sourceDomain(new URL(url).hostname);
    const owned = ownsSourcePage(url, domains, site?.exclusions ?? []);
    if (!owned && (ownedOnly || domains.has(host))) return;
    const current = inventory.get(url);
    if (current) {
      if (!current.origins.includes(origin)) current.origins.push(origin);
      if (!current.markets.includes(country)) current.markets.push(country);
      if (current.firstSeen > firstSeen) current.firstSeen = firstSeen;
      return;
    }
    inventory.set(url, {
      url,
      owned,
      rival: owned ? null : (rivalsByHost.get(host) ?? null),
      origins: [origin],
      firstSeen,
      market: country,
      markets: [country],
      status: "unread",
      versions: [],
      reviews: [],
    });
  }

  const [read] = await tx
    .select()
    .from(siteReads)
    .where(matches(scope, siteReads))
    .orderBy(desc(siteReads.readAt))
    .limit(1);
  if (site)
    add(
      site.url,
      "Website",
      site.editedAt?.toISOString() ?? created,
      market,
      true,
    );
  if (read) {
    const { data, readAt } = read;
    const date = readAt.toISOString();
    add(data.originalUrl, "Website", date, market, true);
    if (data.finalUrl !== data.originalUrl)
      add(data.finalUrl, "Redirect", date, market, true);
    add(data.canonicalUrl, "Canonical", date, market, true);
    for (const url of data.candidates) add(url, "Sitemap", date, market, true);
  }
  const ownedPages = await ownedSourcePages(
    tx,
    scope,
    domains,
    site?.exclusions ?? [],
  );
  for (const row of ownedPages)
    add(row.page, "Answer", row.createdAt, row.market, true);
  for (const row of report.citations)
    add(row.page, "Citation", row.createdAt, row.market, false);
  const saved = await tx.select().from(pages).where(matches(scope, pages));
  const history = await inspectionHistory(tx, scope);
  const observedMarkets = new Map(
    history.map(({ url, market }) => [url, market]),
  );
  for (const page of saved) {
    for (const origin of page.origins)
      add(
        page.url,
        origin,
        page.firstSeen.toISOString(),
        inventory.get(page.url)?.market ??
          observedMarkets.get(page.url) ??
          market,
        false,
      );
  }
  const versions = new Map<string, SourcePage>();
  for (const {
    url,
    id,
    status,
    market: country,
    snapshotId,
    audit,
  } of history) {
    const page = inventory.get(url);
    if (!page) continue;
    if (page.status === "unread") page.status = status;
    if (!page.markets.includes(country)) page.markets.push(country);
    if (!audit) continue;
    versions.set(id, page);
    const { observedAt } = audit;
    page.versions.push({ id, market: country, snapshotId, observedAt, audit });
    if (!page.owned) continue;
    if (audit.finalUrl !== url)
      add(audit.finalUrl, "Redirect", observedAt, country, true);
    for (const step of audit.redirects)
      add(step.to, "Redirect", step.observedAt, country, true);
    add(audit.canonicalUrl, "Canonical", observedAt, country, true);
    for (const link of audit.internalLinks)
      add(link, "Internal link", observedAt, country, true);
    for (const link of audit.sitemap)
      add(link, "Sitemap", observedAt, country, true);
  }
  const reviews = await tx
    .select()
    .from(sourceReviews)
    .where(matches(scope, sourceReviews))
    .orderBy(desc(sourceReviews.createdAt));
  for (const {
    versionId,
    actorName,
    createdAt,
    decision,
    evidence,
  } of reviews) {
    versions.get(versionId)?.reviews.push({
      versionId,
      actorName,
      createdAt: createdAt.toISOString(),
      decision,
      evidence,
    });
  }
  const boundary =
    "Partial inventory from the website, saved answers and inspected HTML. Each inspection can discover up to 50 sitemap entries and 50 internal links. Unlisted pages may still exist.";
  return { site, inventory, saved, company, market, boundary };
}
