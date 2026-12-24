import { sql } from "drizzle-orm";
import {
  pageRoles,
  type ModelPins,
  type ModelPin,
  articleRevision,
  connectedRepository,
  contentBrief,
  type CurrentUser,
} from "@repo/contracts";
import type { Database } from "./index";
import { modelPins, pinnedKey, requirePins } from "./automation";
import { contentAuthorization } from "./content-authorization";
import { setScope, required, WorkspaceError, type Tx } from "./tenant";
import { openSecret, sealSecret } from "./vault";

type Mode = "preview" | "pull_request";
type Settings = Mode | "off";
type Scope = { w: string; p: string; actor: string; revision: string };
type Build = {
  id: string;
  kind: Mode;
  lease: string;
  attempts: number;
  progress: string | null;
  modelRoutes: ModelPins | null;
  progressVersion: number;
  artifact: string | null;
  report: Record<string, unknown>;
};
type Ticket = Pick<Build, "id" | "lease">;
type Update = {
  status: "building" | "publishing" | "preview" | "opened" | "failed";
  report: Record<string, unknown>;
  progress?: string | null;
  artifact?: string;
  desktop?: string;
  mobile?: string;
};

const expiry = sql`clock_timestamp() + interval '18 minutes'`;

export async function nextPageBuild(database: Database) {
  const { rows } = await database.db.execute<Scope>(
    sql`select * from pedicule.next_page_build()`,
  );
  return rows[0];
}

export function publicationStore(
  database: Database,
  actor: Pick<CurrentUser, "id">,
  w: string,
  p: string,
  revision: string,
  vault: string | undefined,
) {
  const scope = { workspaceId: w, projectId: p };
  const scoped = async <T>(
    mode: "read" | "write",
    action: (tx: Tx, grant: string, sha: string, owner: boolean) => Promise<T>,
  ) => {
    return database.db.transaction(async (tx) => {
      await setScope(tx, actor.id, w, p, "");
      if (mode === "write")
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${w},0))`,
        );
      const access = await contentAuthorization(tx, {
        workspaceId: w,
        projectId: p,
      });
      if (!access.active || !access.repository || !access.grantId)
        throw new WorkspaceError(409, "QUEUE_CHANGED");
      const { rows } = await tx.execute<{ owner: boolean }>(
        sql`select pedicule.owns(${w}) as owner from projects where workspace_id=${w} and id=${p}`,
      );
      const owner = required(rows[0]).owner;
      if (mode === "write" && !owner)
        throw new WorkspaceError(403, "FORBIDDEN");
      return action(tx, access.grantId, access.repository.sha, owner);
    });
  };
  async function source(tx: Tx, grant: string) {
    const { rows } = await tx.execute<{
      brief: unknown;
      draft: unknown;
      site: string;
      current_research: boolean;
      can_publish: boolean;
      repository: unknown;
    }>(sql`
   select b.data||jsonb_build_object('research',r.sheet) as brief,d.data||jsonb_build_object('review',d.review) as draft,s.url as site,c.repository,
     d.data->>'researchAt'=r.sheet->>'createdAt' as current_research,
     (d.review->>'status'='ready' and d.due_at is null and d.data->>'researchAt'=r.sheet->>'createdAt' and
     jsonb_array_length(d.review#>'{evidence,claims}')>0 and (not c.require_approval or d.approved_by is not null)) as can_publish
   from content_briefs b join article_revisions d on d.brief_id=b.id join brief_research r on r.brief_id=b.id
   join content_connections c on c.launch_id=b.grant_id join site_profiles s on (s.workspace_id,s.project_id)=(b.workspace_id,b.project_id)
   join actions a on a.id=b.action_id
   where b.workspace_id=${w} and b.project_id=${p} and b.grant_id=${grant} and d.id=${revision} and a.status='accepted'
   and r.sheet->>'status'='ready' and (r.sheet->>'expiresAt')::timestamptz>now()
   and not exists(select from article_revisions n where n.brief_id=b.id and n.revision>d.revision)`);
    const row = rows[0];
    if (!row) throw new WorkspaceError(409, "STALE_DRAFT");
    const repository = connectedRepository.parse(row.repository);
    const brief = contentBrief.parse(row.brief);
    if (
      brief.policy.sha !== repository.sha ||
      brief.policy.repositoryId !== repository.repositoryId
    )
      throw new WorkspaceError(409, "QUEUE_CHANGED");
    return {
      brief,
      draft: articleRevision.parse(row.draft),
      site: row.site,
      repository,
      currentResearch: row.current_research === true,
      publish: row.can_publish === true,
    };
  }
  function get() {
    return scoped("read", async (tx, grant, sha, owner) => {
      const data = await source(tx, grant);
      const { rows } =
        await tx.execute(sql`select s.mode,b.status,coalesce(b.report,'{}'::jsonb) as report,b.desktop is not null and b.mobile is not null as images
      from publication_settings s left join page_builds b on b.launch_id=s.launch_id and b.sha=s.sha and b.revision_id=${revision}
      where s.launch_id=${grant} and s.sha=${sha}`);
      return {
        owner,
        sha,
        repository: data.repository.fullName,
        publish: data.publish,
        mode: "off",
        ...rows[0],
      };
    });
  }
  function image(size: "mobile" | "desktop") {
    return scoped("read", async (tx, grant, sha) => {
      const { rows } = await tx.execute<{ image: string | null }>(
        sql`select ${size === "desktop" ? sql`desktop` : sql`mobile`} as image from page_builds where launch_id=${grant} and revision_id=${revision} and sha=${sha}`,
      );
      return Buffer.from(required(rows[0]?.image), "base64");
    });
  }
  function enqueue(mode: Settings, automatic: boolean, expected: string) {
    return scoped("write", async (tx, grant, sha) => {
      if (sha !== expected) throw new WorkspaceError(409, "QUEUE_CHANGED");
      const routes =
        mode === "off"
          ? null
          : requirePins(await modelPins(tx, scope, pageRoles), pageRoles);
      if (mode !== "off") {
        for (const role of pageRoles)
          await pinnedKey(tx, scope, required(routes?.[role]?.[0]), vault);
        const active = await source(tx, grant);
        if (!active.currentResearch)
          throw new WorkspaceError(409, "STALE_DRAFT");
        if (!automatic && mode === "pull_request" && !active.publish)
          throw new WorkspaceError(409, "REVIEW_REQUIRED");
      }
      await tx.execute(sql`insert into publication_settings(launch_id,sha,actor,mode) values(${grant},${sha},${actor.id},${automatic ? mode : "off"})
     on conflict(launch_id) do update set mode=case when ${automatic} then excluded.mode else publication_settings.mode end`);
      if (automatic) {
        await tx.execute(sql`update page_builds set status=case when desktop is null then 'failed' else 'preview' end, lease=null,progress=null,report=report||'{"error":"STOPPED"}'::jsonb
     where launch_id=${grant} and status in ('queued','publishing','building') and (${mode}='off' or kind='pull_request' and ${mode}='preview')`);
        return;
      }
      if (mode === "off") throw new WorkspaceError(400, "INVALID_INPUT");
      await tx.execute(sql`insert into page_builds(launch_id,revision_id,sha,kind,model_routes) values(${grant},${revision},${sha},${mode},${JSON.stringify(routes)}::jsonb)
     on conflict(launch_id,revision_id,sha) do update set kind=excluded.kind,status='queued',due=now(),attempts=0,lease=null,progress=null,model_routes=excluded.model_routes,
       report=page_builds.report-'error' where page_builds.status='failed' or (page_builds.status='preview' and excluded.kind='pull_request')`);
    });
  }
  const context = (id: string, field: "page" | "page-progress") =>
    Buffer.from(JSON.stringify([field, w, p, revision, id]));
  function acquire(ticket: Ticket | null) {
    return scoped("write", async (tx, grant, sha) => {
      const data = await source(tx, grant);
      if (!data.currentResearch) return null;
      if (!ticket && data.publish)
        await tx.execute(sql`insert into page_builds(launch_id,revision_id,sha,kind)
     select launch_id,${revision},sha,mode from publication_settings where launch_id=${grant} and mode<>'off'
     on conflict(launch_id,revision_id,sha) do update set kind=excluded.kind,status='queued',due=now(),attempts=0,progress=null,model_routes=null,report=page_builds.report-'error'
      where (page_builds.status='preview' and excluded.kind='pull_request')
         or (page_builds.status='failed' and page_builds.attempts=0 and page_builds.report->>'error'='STALE_DRAFT')`);
      const eligible = ticket
        ? sql`id=${ticket.id} and lease=${ticket.lease} and due>clock_timestamp() and status in ('building','publishing')`
        : sql`status in ('queued','building','publishing') and due<=now()
          and not exists(select from page_builds j where j.launch_id=${grant} and j.lease is not null and j.due>now())`;
      const assign = ticket
        ? sql``
        : sql`lease=gen_random_uuid(),attempts=attempts+1,status='building',`;
      const { rows } =
        await tx.execute<Build>(sql`update page_builds set ${assign} due=${expiry}
          where revision_id=${revision} and launch_id=${grant} and sha=${sha} and ${eligible}
            and (kind='preview' or ${data.publish})
          returning id,lease,attempts,kind,artifact,report,progress,model_routes as "modelRoutes",progress_version as "progressVersion"`);
      const build = rows[0];
      if (!build) return null;
      if (!build.modelRoutes) {
        if (ticket || build.attempts !== 1 || build.progress) {
          await tx.execute(
            sql`update page_builds set lease=null,status='failed',report=report||'{"error":"INTERRUPTED","stage":"Build stopped"}'::jsonb where id=${build.id} and lease=${build.lease}`,
          );
          return null;
        }
        const routes = await modelPins(tx, scope, pageRoles);
        if (!routes.design?.length || !routes.visual?.length) {
          await tx.execute(
            sql`update page_builds set lease=null,status='failed',report=report||'{"error":"CONNECTION_UNAVAILABLE","stage":"Build stopped"}'::jsonb where id=${build.id} and lease=${build.lease}`,
          );
          return null;
        }
        await tx.execute(
          sql`update page_builds set model_routes=${JSON.stringify(routes)}::jsonb where id=${build.id} and lease=${build.lease}`,
        );
        build.modelRoutes = routes;
      }
      try {
        const open = (field: "page" | "page-progress", value: string | null) =>
          value === null
            ? null
            : openSecret(context(build.id, field), value, vault);
        return {
          ...data,
          ...build,
          progress: open("page-progress", build.progress),
          artifact: open("page", build.artifact),
        };
      } catch (error) {
        if (
          !(error instanceof WorkspaceError) ||
          error.code !== "VAULT_UNAVAILABLE"
        )
          throw error;
        await tx.execute(sql`update page_builds set status='failed',lease=null,
          report=report||'{"error":"VAULT_UNAVAILABLE","stage":"Build stopped"}'::jsonb
          where id=${build.id} and lease=${build.lease}`);
        return null;
      }
    });
  }
  function claim() {
    return acquire(null);
  }
  function resume(ticket: Ticket) {
    return acquire(ticket);
  }
  async function checkpoint(job: Build, update: Update) {
    const { progressVersion } = job;
    const progress =
      update.artifact ||
      update.status === "preview" ||
      update.status === "opened"
        ? null
        : update.progress;
    await scoped("write", async (tx, grant, sha) => {
      const running =
        update.status === "publishing" || update.status === "building";
      if (update.status !== "failed") {
        const data = await source(tx, grant);
        if (!data.currentResearch) throw new WorkspaceError(409, "STALE_DRAFT");
        if (job.kind === "pull_request" && !data.publish)
          throw new WorkspaceError(409, "REVIEW_REQUIRED");
      }
      const next =
        progress === undefined
          ? sql`progress`
          : progress === null
            ? sql`null`
            : sql`${sealSecret(context(job.id, "page-progress"), progress, vault)}`;
      const saved =
        await tx.execute(sql`update page_builds set status=${update.status},report=report||${JSON.stringify(update.report)}::jsonb,
       lease=case when ${running} then lease else null end,
       due=case when ${running} then ${expiry} else due end,
       progress=${next},progress_version=progress_version+1,
       artifact=coalesce(${update.artifact ? sealSecret(context(job.id, "page"), update.artifact, vault) : null},artifact),
       desktop=coalesce(${update.desktop ?? null},desktop),mobile=coalesce(${update.mobile ?? null},mobile)
       where id=${job.id} and launch_id=${grant} and sha=${sha} and revision_id=${revision} and lease=${job.lease}
         and progress_version=${progressVersion} and kind=${job.kind} and due>clock_timestamp() returning id`);
      if (!saved.rows.length) throw new WorkspaceError(409, "STALE_DRAFT");
    });
    job.progressVersion = progressVersion + 1;
    if (progress !== undefined) job.progress = progress;
  }
  function saveProgress(job: Build, data: string) {
    return checkpoint(job, { status: "building", report: {}, progress: data });
  }
  function key(job: Build, pin: ModelPin) {
    return scoped("write", async (tx, grant, sha) => {
      const active =
        await tx.execute(sql`select id from page_builds where id=${job.id} and launch_id=${grant} and revision_id=${revision} and sha=${sha}
        and lease=${job.lease} and progress_version=${job.progressVersion} and due>clock_timestamp()
        and exists(select from jsonb_each(model_routes) r where r.value @> ${JSON.stringify([pin])}::jsonb)`);
      if (!active.rowCount) throw new WorkspaceError(409, "STALE_DRAFT");
      return pinnedKey(tx, scope, pin, vault);
    });
  }
  return { get, image, enqueue, claim, resume, checkpoint, saveProgress, key };
}
export type PageJob = NonNullable<
  Awaited<ReturnType<ReturnType<typeof publicationStore>["claim"]>>
>;
