import {
  type CrawlReport,
  type CurrentUser,
  supportedFacts,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  crawlPages,
  crawls,
  siteContentVersions as versions,
} from "./crawl-schema";
import type { Database } from "./index";
import { siteProfiles } from "./site-schema";
import { tasks } from "./task-schema";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";

export function crawlService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped } = tenant(database, actor);
  async function report(tx: Tx, writing: boolean): Promise<CrawlReport> {
    const [profile] = await tx
      .select({
        url: siteProfiles.url,
        reviewed: siteProfiles.reviewed,
        exclusions: siteProfiles.exclusions,
        verified: sql<boolean>`pedicule.host_verified(${workspaceId},${projectId},${siteProfiles.hostname})`,
      })
      .from(siteProfiles)
      .where(
        and(
          eq(siteProfiles.workspaceId, workspaceId),
          eq(siteProfiles.projectId, projectId),
        ),
      );
    const { url, reviewed, exclusions, verified } = required(profile);
    const empty: CrawlReport = {
      status: "idle",
      startedAt: null,
      finishedAt: null,
      error: null,
      processed: 0,
      pending: 0,
      truncated: false,
      sitemaps: [],
      sitemapUrls: [],
      skipped: [],
      pages: [],
      removed: [],
    };
    if (writing && (!reviewed || !verified)) return empty;

    const scope = and(
      eq(crawls.workspaceId, workspaceId),
      eq(crawls.projectId, projectId),
    );
    const current = sql<boolean>`${crawls.checkpoint}->>'url' = ${url}
      and ${crawls.checkpoint}->'exclusions' = ${JSON.stringify(exclusions)}::jsonb`;
    const history = () =>
      tx
        .select({
          id: crawls.taskId,
          startedAt: crawls.createdAt,
          finishedAt: tasks.finishedAt,
          status: tasks.status,
          error: tasks.lastError,
          current,
          processed: tx.$count(
            crawlPages,
            and(
              eq(crawlPages.workspaceId, crawls.workspaceId),
              eq(crawlPages.projectId, crawls.projectId),
              eq(crawlPages.taskId, crawls.taskId),
            ),
          ),
          checkpoint: crawls.checkpoint,
        })
        .from(crawls)
        .innerJoin(tasks, eq(tasks.id, crawls.taskId))
        .orderBy(desc(crawls.createdAt));
    const [latest] = await history().where(scope).limit(1);
    if (!latest?.current) return empty;
    const status = latest.status === "review" ? "failed" : latest.status;
    if (writing && status !== "completed") return empty;
    const [complete, prior] = await history()
      .where(
        and(
          scope,
          current,
          eq(tasks.status, "completed"),
          sql`pedicule.usable_crawl(${workspaceId},${projectId}) IS NOT NULL`,
        ),
      )
      .limit(2);
    const snapshot = complete ?? latest;
    const filter = (id: string) =>
      and(
        eq(crawlPages.workspaceId, workspaceId),
        eq(crawlPages.projectId, projectId),
        eq(crawlPages.taskId, id),
      );
    const before = prior
      ? await tx
          .select({ url: crawlPages.url, version: crawlPages.version })
          .from(crawlPages)
          .where(filter(prior.id))
      : [];
    const previous = new Map(before.map((v) => [v.url, v.version]));
    const results = complete
      ? await tx
          .select({ version: versions.version, data: versions.data })
          .from(crawlPages)
          .innerJoin(
            versions,
            and(
              eq(versions.workspaceId, crawlPages.workspaceId),
              eq(versions.projectId, crawlPages.projectId),
              eq(versions.url, crawlPages.url),
              eq(versions.version, crawlPages.version),
            ),
          )
          .where(filter(complete.id))
          .orderBy(crawlPages.url)
      : [];
    const pages: CrawlReport["pages"] = results.map(({ data, version }) => {
      const old = previous.get(data.url);
      previous.delete(data.url);
      const { text, ...view } = data;
      return {
        ...view,
        facts: supportedFacts(data),
        version,
        change:
          old === undefined ? "new" : old === version ? "unchanged" : "changed",
      };
    });
    const { sitemaps, sitemapUrls, truncated } = snapshot.checkpoint;
    const skipped =
      status === "failed"
        ? latest.checkpoint.skipped
        : snapshot.checkpoint.skipped;
    return {
      status,
      startedAt: latest.startedAt.toISOString(),
      finishedAt: latest.finishedAt?.toISOString() ?? null,
      error:
        status === "failed"
          ? latest.error === "empty_crawl"
            ? "empty_crawl"
            : "worker_failed"
          : status === "cancelled"
            ? "site_changed"
            : null,
      processed: latest.processed,
      pending: latest.checkpoint.pending.length,
      truncated,
      sitemaps,
      sitemapUrls,
      skipped,
      pages,
      removed: truncated || skipped.length ? [] : [...previous.keys()],
    };
  }

  async function start() {
    return scoped(workspaceId, projectId, "write", async (tx, role) => {
      authorize(role, "sites.manage");
      const { rows } = await tx.execute<{ status: string }>(
        sql`select pedicule.queue_crawl(${workspaceId},${projectId}) as status`,
      );
      const { status } = required(rows[0]);
      if (status === "unverified")
        throw new WorkspaceError(409, "DOMAIN_UNVERIFIED");
      if (status === "limited") throw new WorkspaceError(429, "WEBSITE_LIMIT");
      if (status !== "queued" && status !== "pending")
        throw new WorkspaceError(404, "NOT_FOUND");
      const result = await report(tx, false);
      if (status === "pending" && result.status === "idle")
        throw new WorkspaceError(409, "CRAWL_SETTINGS_CHANGED");
      return result;
    });
  }
  function read(writing: boolean) {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      return report(tx, writing);
    });
  }
  async function writingEvidence() {
    const { pages } = await read(true);
    return pages.flatMap((page) =>
      page.facts
        .filter((f) => f.kind !== "style")
        .map((f) => ({
          ...f,
          version: page.version,
          fingerprint: page.fingerprint,
        })),
    );
  }
  return { get: () => read(false), start, writingEvidence };
}
