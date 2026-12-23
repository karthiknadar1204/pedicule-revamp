import { createHash, randomBytes } from "node:crypto";
import type {
  CurrentUser,
  SiteBatch,
  SiteCollector,
  SiteReceipt,
  SiteSource,
  SiteTraffic,
} from "@repo/contracts";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { Database } from "./index";
import { siteCollectors } from "./site-event-schema";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { projects } from "./workspace-schema";

type Window = { from: string; to: string; timeZone: string };
type SiteAuth = { key: string } | { workspaceId: string; projectId: string };
const errors = {
  SITE_KEY_INVALID: 403,
  FORBIDDEN: 403,
  SITE_UNVERIFIED: 409,
  SITE_SOURCE_MISMATCH: 409,
  INVALID_INPUT: 400,
  SITE_EVENT_TIME: 400,
  SITE_EVENT_LIMIT: 429,
} as const;

function digest(key: string) {
  return createHash("sha256").update(key).digest("hex");
}

async function receive(
  db: Pick<Tx, "execute">,
  auth: SiteAuth,
  batch: SiteBatch,
): Promise<SiteReceipt> {
  const key = "key" in auth ? digest(auth.key) : null;
  const scope = "workspaceId" in auth ? auth : null;
  const items = JSON.stringify([...batch.events, ...batch.gaps]);
  const { rows } = await db.execute<{
    result: SiteReceipt | { error: keyof typeof errors };
  }>(sql`select pedicule.receive_site_events(${key},${scope?.workspaceId ?? null},
    ${scope?.projectId ?? null},${batch.hostname},${batch.collection},${items}::jsonb) as result`);
  const { result } = required(rows[0]);
  if ("error" in result)
    throw new WorkspaceError(errors[result.error], result.error);
  return result;
}

export function ingestSiteEvents(
  database: Database,
  key: string,
  batch: SiteBatch,
) {
  return receive(database.db, { key }, batch);
}

export async function queueCollectorDnsChecks(database: Database) {
  const { rows } = await database.db.execute<{ queued: number }>(
    sql`select pedicule.queue_collector_dns_checks() as queued`,
  );
  return required(rows[0]).queued;
}

export async function purgeSiteEvents(database: Database) {
  await database.db.execute(sql`select pedicule.purge_site_events()`);
}

export function siteEventService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped, audit } = tenant(database, actor);
  const scope = { workspaceId, projectId };
  function access<T>(mode: "read" | "write", action: (tx: Tx) => Promise<T>) {
    return scoped(workspaceId, projectId, mode, async (tx, role) => {
      authorize(role, mode === "write" ? "connections.manage" : "reports.read");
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
      return action(tx);
    });
  }

  async function list(tx: Tx): Promise<SiteCollector[]> {
    const { rows } = await tx.execute<{
      hostname: string;
      verified: boolean;
      collection: SiteSource | null;
      issued: string | null;
      received: string | null;
    }>(sql`select d.hostname,pedicule.host_verified(d.workspace_id,d.project_id,d.hostname) as verified,
          c.collection,c.issued_at as issued,c.last_received_at as received
        from project_domains d join site_profiles s using(workspace_id,project_id)
        left join site_collectors c on c.workspace_id=d.workspace_id and c.project_id=d.project_id and c.hostname=d.hostname
        where d.workspace_id=${workspaceId} and d.project_id=${projectId}
        order by (d.hostname=s.hostname) desc,d.hostname`);
    return rows.map(({ issued, received, ...row }) => ({
      ...row,
      issuedAt: issued ? new Date(issued).toISOString() : null,
      lastReceivedAt: received ? new Date(received).toISOString() : null,
    }));
  }

  function issue(hostname: string, collection: SiteSource, rotate: boolean) {
    return access("write", async (tx) => {
      const current = required(
        (await list(tx)).find((row) => row.hostname === hostname),
      );
      if (!current.verified) throw new WorkspaceError(409, "SITE_UNVERIFIED");
      if (current.collection && !rotate)
        throw new WorkspaceError(409, "SITE_KEY_ACTIVE");
      const key = "ped_site_" + randomBytes(32).toString("base64url");
      const keyDigest = digest(key);
      await tx.execute(sql`
        insert into site_collectors(workspace_id,project_id,hostname,collection,key_digest,issued_at)
        values(${workspaceId},${projectId},${hostname},${collection},${keyDigest},now())
        on conflict(workspace_id,project_id,hostname) do update set
          collection=${collection}, key_digest=${keyDigest}, issued_at=now()`);
      await audit(
        tx,
        workspaceId,
        projectId,
        current.collection ? "site.key_rotated" : "site.key_issued",
        hostname,
      );
      return { key };
    });
  }

  function revoke(hostname: string) {
    return access("write", async (tx) => {
      const [updated] = await tx
        .update(siteCollectors)
        .set({ collection: null, keyDigest: null, issuedAt: null })
        .where(
          and(
            eq(siteCollectors.workspaceId, workspaceId),
            eq(siteCollectors.projectId, projectId),
            eq(siteCollectors.hostname, hostname),
            isNotNull(siteCollectors.collection),
          ),
        )
        .returning({ hostname: siteCollectors.hostname });
      required(updated);
      await audit(tx, workspaceId, projectId, "site.key_revoked", hostname);
    });
  }

  function importLogs(batch: SiteBatch) {
    return access("write", async (tx) => {
      if (batch.collection !== "logs")
        throw new WorkspaceError(409, "SITE_SOURCE_MISMATCH");
      const result = await receive(tx, scope, batch);
      if (result.accepted || result.gaps)
        await audit(
          tx,
          workspaceId,
          projectId,
          "site.logs_imported",
          batch.hostname,
        );
      return result;
    });
  }

  function report({ from, to, timeZone }: Window): Promise<SiteTraffic> {
    return access("read", async (tx) => {
      const collectors = await list(tx);
      const period = sql`workspace_id=${workspaceId} and project_id=${projectId}
        and occurred_at >= (${from}::date::timestamp at time zone ${timeZone})
        and occurred_at < ((${to}::date+1)::timestamp at time zone ${timeZone})`;
      const maxRows = 5000;
      const maxGaps = 100;
      type Row = Omit<SiteTraffic["rows"][number], "lastAt"> & { at: string };
      type Gap = Omit<SiteTraffic["gaps"][number], "at"> & { at: string };
      const { rows } = await tx.execute<Row>(sql`
        select hostname,path,kind,confidence,source,status,collection,count(*)::int as count,max(occurred_at) as "at"
        from site_events where ${period} and reason is null
        group by hostname,path,kind,confidence,source,status,collection
        order by count desc,"at" desc,hostname,path,kind,confidence,source,status,collection limit ${maxRows + 1}`);
      const { rows: gaps } = await tx.execute<Gap>(sql`
        select hostname,occurred_at as "at",reason,lost as count from site_events
        where ${period} and reason is not null order by occurred_at desc,hostname,event_digest limit ${maxGaps + 1}`);
      return {
        collectors,
        rows: rows
          .slice(0, maxRows)
          .map(({ at, ...row }) => ({
            ...row,
            lastAt: new Date(at).toISOString(),
          })),
        gaps: gaps
          .slice(0, maxGaps)
          .map(({ at, ...row }) => ({
            ...row,
            at: new Date(at).toISOString(),
          })),
        truncated: rows.length > maxRows || gaps.length > maxGaps,
      };
    });
  }

  return {
    collectors: () => access("read", list),
    issue,
    revoke,
    importLogs,
    report,
  };
}
