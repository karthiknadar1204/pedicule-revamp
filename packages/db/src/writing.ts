import { currentBriefFilter } from "./replenish-content";
import { writingPace } from "./writing-cadence";
import { checkResearchHealth } from "./research-health";
import { prioritize } from "./idea-queue";
import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  articleRevision,
  automationModel,
  can,
  contentBrief,
  defaultAutomationModel,
  planArticle,
  prepareRevision,
  writingCost,
  writingReport,
  writingTask,
  writingUpdate,
  type CurrentUser,
  type ModelRoute,
  type WritingTask,
  type ArticleSubmission,
  type ArticleRevision,
  type WritingUpdate,
  type WorkspaceRole,
} from "@repo/contracts";
import type { Database } from "./index";
import { periodOf } from "./project-usage";
import { modelPins } from "./automation";
import { contentAuthorization } from "./content-authorization";
import { contentConnections } from "./content-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { spendingAccess } from "./spending";
import { required, setScope, type Tx, WorkspaceError } from "./tenant";
import {
  writingGrants as grants,
  writingRuns as runs,
  articleRevisions as revisions,
} from "./writing-schema";

type Grant = typeof grants.$inferSelect;
type Access = Awaited<ReturnType<typeof contentAuthorization>>;
const period = () => periodOf(new Date());

async function insertDraft(
  tx: Tx,
  draft: ArticleRevision,
  agentId: string | null,
) {
  await tx.execute(sql`insert into article_revisions(id,brief_id,revision,data,agent_id)
    values(${draft.id},${draft.briefId},${draft.revision},${JSON.stringify(draft)}::jsonb,${agentId})`);
}

async function activeGrant(tx: Tx, scope: ProviderScope) {
  const [grant] = await tx
    .select()
    .from(grants)
    .where(and(matches(scope, grants), isNull(grants.stoppedAt)));
  return grant;
}

async function selectTask(
  tx: Tx,
  scope: ProviderScope,
  launchId: string,
  id: string | null,
  excludeGrant: string | null,
  mode: "managed" | "agent",
): Promise<WritingTask | null> {
  const { rows } = await tx.execute<{
    data: unknown;
    position: number;
    manual: boolean;
    company: string;
    language: string;
    description: string;
    revision: number;
  }>(sql`
 select b.position,b.manually_ordered as manual,b.data||jsonb_build_object('research',r.sheet) as data,s.company,s.language,s.description,
 coalesce((select max(d.revision) from article_revisions d where d.brief_id=b.id),0) as revision
 from content_briefs b join actions a on b.action_id=a.id join brief_research r on r.brief_id=b.id
 join site_profiles s on (s.workspace_id,s.project_id)=(b.workspace_id,b.project_id)
 where b.workspace_id=${scope.workspaceId} and b.project_id=${scope.projectId} and b.grant_id=${launchId}
 and a.status='accepted' and r.sheet->>'status'='ready' and (r.sheet->>'expiresAt')::timestamptz>now()
 and (${mode === "agent"} or jsonb_typeof(r.sheet#>'{details,plan}')='object')
 and b.data#>>'{topic,action}' in ('create','refresh','improve')
 and ${id ? sql`b.id=${id}` : sql`not exists(select from article_revisions d where d.brief_id=b.id)`}
 and not exists(select from writing_runs j where j.brief_id=b.id and
 (j.status in ('planned','sending','batch','uncertain') or j.grant_id=${excludeGrant}::uuid))
 order by b.position,b.id limit 200`);
  const tasks = rows.map(({ data, ...row }) => {
    const brief = contentBrief.parse(data);
    return { ...row, brief, topic: brief.topic };
  });
  const eligible =
    mode === "managed" && tasks.length
      ? await currentBriefFilter(tx, scope, launchId)
      : null;
  const ordered = eligible
    ? await prioritize(
        tx,
        launchId,
        tasks.filter(({ brief }) => eligible(brief)),
      )
    : tasks;
  for (const { brief, company, language, description, revision } of ordered) {
    const plan = planArticle(brief);
    if (plan && (mode === "agent" || plan.strategy))
      return writingTask.parse({
        brief,
        company,
        language: language || "en",
        description,
        plan,
        baseRevision: revision,
      });
  }
  return null;
}

function estimate(route: ModelRoute) {
  const model = automationModel(route);
  return {
    supplier: model.supplier,
    model: model.label,
    managed: writingCost(route, false),
    batch: model.batch ? writingCost(route, true) : undefined,
  };
}

function grantModel(grant: Grant) {
  return grant.modelRoutes?.writing?.[0] ?? defaultAutomationModel;
}

async function report(
  tx: Tx,
  scope: ProviderScope,
  role: WorkspaceRole,
  available: boolean,
) {
  const access = await contentAuthorization(tx, scope);
  const current = await activeGrant(tx, scope);
  const grant = current?.launchId === access.grantId ? current : null;
  const next =
    access.active && access.grantId
      ? await selectTask(tx, scope, access.grantId, null, null, "managed")
      : null;
  const { rows } = await tx.execute(sql`
 select r.id,r.brief_id as "briefId",g.method,r.status,r.receipt,r.error,r.created_at as "createdAt"
 from writing_runs r join writing_grants g on r.grant_id=g.id
 where g.workspace_id=${scope.workspaceId} and g.project_id=${scope.projectId} and g.launch_id=${access.grantId}
 order by r.created_at desc limit 40`);
  const drafts = await tx.execute<{ data: unknown }>(sql`
 select d.data||jsonb_build_object('review',case
   when d.review is null and r.sheet->>'status'='insufficient' then
     jsonb_build_object('status','blocked','checkedAt',null,'canonical','','passes',jsonb_build_array(r.sheet->'reasons'))
   when d.review is null then null
   when d.review->>'status'='blocked' then d.review
   when r.sheet is null or r.sheet->>'status'<>'ready' or (r.sheet->>'expiresAt')::timestamptz<=now()
     then d.review||'{"status":"blocked","passes":[["Research needs to be refreshed."]]}'::jsonb
   when ${access.requireApproval} then d.review||jsonb_build_object('status',case when d.approved_by is null then 'approval' else 'approved' end)
   else d.review end) as data
 from article_revisions d join content_briefs b on b.id=d.brief_id
 left join brief_research r on r.brief_id=b.id
 where b.workspace_id=${scope.workspaceId} and b.project_id=${scope.projectId} and b.grant_id=${access.grantId}
 order by d.created_at desc,d.revision desc limit 40`);
  const totals = grant ? await usage(tx, grant) : null;
  const selected = (await modelPins(tx, scope, ["writing"])).writing?.[0];
  const quote = selected && estimate(selected);
  return writingReport.parse({
    pace:
      access.active && can(role, "spend")
        ? await writingPace(tx, scope, new Date())
        : undefined,
    estimate: quote,
    activeEstimate: grant?.method ? estimate(grantModel(grant)) : undefined,
    model: quote?.model,
    batchAvailable: quote?.batch !== undefined,
    manage: can(role, "spend"),
    requireApproval: access.requireApproval,
    available: available && !!selected,
    mode: grant?.mode ?? "off",
    method: grant?.method ?? null,
    spentMicros: totals?.spent ?? 0,
    reservedMicros: totals?.reserved ?? 0,
    nextId: next?.brief.id ?? null,
    runs: rows.map((r) => ({
      ...r,
      createdAt: new Date(String(r.createdAt)).toISOString(),
    })),
    revisions: drafts.rows.map((r) => r.data),
  });
}

async function usage(tx: Tx, grant: Grant) {
  const { rows } = await tx.execute<{
    spent: number;
    reserved: number;
  }>(sql`
 select coalesce(sum(spent_micros),0)::int spent,coalesce(sum(reserved_micros),0)::int reserved from writing_runs
 where grant_id=${grant.id} and (${grant.mode}='once' or period=${period()})`);
  return required(rows[0]);
}

async function busy(tx: Tx, scope: ProviderScope) {
  const { rows } = await tx.execute(sql`
 select from writing_runs r join writing_grants g on r.grant_id=g.id
 where g.workspace_id=${scope.workspaceId} and g.project_id=${scope.projectId}
 and r.status in ('planned','sending','batch') limit 1`);
  return rows.length > 0;
}

async function reserve(tx: Tx, scope: ProviderScope, grant: Grant) {
  if (!grant.method) return;
  const pace = await writingPace(tx, scope, new Date());
  if (grant.mode === "monthly" && pace.awaitingReview) return;
  if (!pace.available) {
    if (grant.mode === "once")
      throw new WorkspaceError(409, "WRITING_INTERVAL");
    if (pace.nextAt) {
      await tx
        .update(grants)
        .set({ nextAt: new Date(pace.nextAt) })
        .where(eq(grants.id, grant.id));
    }
    return;
  }
  const cost = writingCost(grantModel(grant), grant.method === "batch");
  const task = await selectTask(
    tx,
    scope,
    grant.launchId,
    null,
    grant.id,
    "managed",
  );
  if (!task) {
    if (grant.mode === "once") throw new WorkspaceError(409, "NO_READY_BRIEF");
    return;
  }
  const month = period();
  await tx.insert(runs).values({
    grantId: grant.id,
    briefId: task.brief.id,
    plan: task.plan,
    researchAt: required(task.brief.research).createdAt,
    period: month,
    reservedMicros: cost,
  });
}

function ensureAccess(
  access: Access,
  grant: Grant | undefined,
  actor: CurrentUser,
) {
  if (
    !access.active ||
    !grant ||
    grant.actorId !== actor.id ||
    access.grantId !== grant.launchId
  )
    throw new WorkspaceError(409, "WRITING_UNAVAILABLE");
  return grant;
}

export function writingService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
  available: boolean,
) {
  const scope = { workspaceId, projectId };
  const access = spendingAccess(database, actor, workspaceId, projectId);
  async function update(change: WritingUpdate) {
    const input = writingUpdate.parse(change);
    return access("spend.write", async (tx, role) => {
      const launch = await contentAuthorization(tx, scope);
      const read = () => report(tx, scope, role, available);
      if (!("grantId" in input)) {
        if (!launch.active || !launch.grantId)
          throw new WorkspaceError(409, "QUEUE_CHANGED");
        if (input.op === "policy") {
          await tx
            .update(contentConnections)
            .set({ requireApproval: input.requireApproval })
            .where(matches(scope, contentConnections));
        } else if (input.op === "edit") {
          const [draft] = await tx
            .select()
            .from(revisions)
            .where(eq(revisions.id, input.revisionId));
          const task =
            draft &&
            (await selectTask(
              tx,
              scope,
              launch.grantId,
              draft.briefId,
              null,
              "agent",
            ));
          if (
            !task ||
            task.baseRevision !== draft.revision ||
            task.brief.research?.createdAt !== input.researchAt
          )
            throw new WorkspaceError(409, "STALE_DRAFT");
          const data = prepareRevision(task, input.article, "manual", null);
          if (!data) throw new WorkspaceError(400, "INVALID_EVIDENCE");
          await insertDraft(tx, data, null);
        } else {
          const { rows } = await tx.execute<{ ok: boolean }>(
            sql`select pedicule.review_action(${input.revisionId},${input.op === "approve"}) ok`,
          );
          if (!rows[0]?.ok) throw new WorkspaceError(409, "STALE_DRAFT");
        }
        return read();
      }
      if (
        launch.grantId !== input.grantId ||
        (!launch.active && input.op !== "stop")
      )
        throw new WorkspaceError(409, "QUEUE_CHANGED");
      if ("method" in input) {
        const [prior] = await tx
          .select()
          .from(grants)
          .where(and(matches(scope, grants), eq(grants.id, input.requestId)));
        if (prior) {
          if (
            prior.launchId !== input.grantId ||
            prior.mode !== input.op ||
            prior.method !== input.method
          )
            throw new WorkspaceError(409, "QUEUE_CHANGED");
          return read();
        }
        if (!available) throw new WorkspaceError(409, "WRITING_UNAVAILABLE");
        if (await busy(tx, scope))
          throw new WorkspaceError(409, "WRITING_ACTIVE");
      }
      await tx
        .update(grants)
        .set({ stoppedAt: new Date() })
        .where(and(matches(scope, grants), isNull(grants.stoppedAt)));
      if (input.op === "stop") return read();
      const automated = "method" in input;
      const modelRoutes = automated
        ? await modelPins(tx, scope, ["writing"])
        : undefined;
      const connection = modelRoutes?.writing?.[0];
      if (
        automated &&
        input.method === "batch" &&
        connection &&
        !automationModel(connection).batch
      )
        throw new WorkspaceError(409, "BATCH_UNAVAILABLE");
      if (automated && !connection)
        throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
      const [grant] = await tx
        .insert(grants)
        .values({
          ...scope,
          id: automated ? input.requestId : crypto.randomUUID(),
          launchId: input.grantId,
          actorId: actor.id,
          mode: input.op,
          method: automated ? input.method : null,
          modelRoutes,
          connectionId: connection?.connectionId,
          connectionVersion: connection?.version,
          nextAt: new Date(Date.now() + 60_000),
        })
        .returning();
      if (automated) await reserve(tx, scope, required(grant));
      return read();
    });
  }
  async function task(id?: string) {
    return access("spend.read", async (tx) => {
      const grant = ensureAccess(
        await contentAuthorization(tx, scope),
        await activeGrant(tx, scope),
        actor,
      );
      return selectTask(tx, scope, grant.launchId, id ?? null, null, "agent");
    });
  }
  async function submit(input: ArticleSubmission, grantId: string) {
    return access("spend.write", async (tx) => {
      const grant = ensureAccess(
        await contentAuthorization(tx, scope),
        await activeGrant(tx, scope),
        actor,
      );
      const { rows } =
        await tx.execute(sql`select from agent_grants where id=${grantId} and owner_id=${actor.id}
 and workspace_id=${workspaceId} and project_id=${projectId} and 'drafts'=any(scopes)
 and revoked_at is null and expires_at>now() and access_expires_at>now() for share`);
      if (!rows.length) throw new WorkspaceError(403, "FORBIDDEN");
      const task = await selectTask(
        tx,
        scope,
        grant.launchId,
        input.id,
        null,
        "agent",
      );
      if (!task || task.brief.research?.createdAt !== input.researchAt)
        throw new WorkspaceError(409, "STALE_DRAFT");
      if (input.baseRevision !== task.baseRevision) {
        const [prior] = await tx
          .select()
          .from(revisions)
          .where(
            and(
              eq(revisions.briefId, input.id),
              eq(revisions.revision, input.baseRevision + 1),
              eq(revisions.agentId, grantId),
            ),
          )
          .orderBy(desc(revisions.revision))
          .limit(1);
        if (
          prior?.data.researchAt === input.researchAt &&
          isDeepStrictEqual(prior.data.article, input.article)
        )
          return articleRevision.parse(prior.data);
        throw new WorkspaceError(409, "STALE_DRAFT");
      }
      const data = prepareRevision(task, input.article, "agent", null);
      if (!data) throw new WorkspaceError(400, "INVALID_EVIDENCE");
      await insertDraft(tx, data, grantId);
      return data;
    });
  }
  return {
    report: () =>
      access("reports.read", (tx, role) => report(tx, scope, role, available)),
    update,
    task,
    submit,
  };
}

export async function dispatchWriting(database: Database) {
  const { rows } = await database.db.execute<{
    id: string;
    workspace_id: string;
    project_id: string;
    actor_id: string;
  }>(sql`select * from pedicule.writing_schedules()`);
  for (const row of rows) {
    await database.db.transaction(async (tx) => {
      const scope = {
        workspaceId: row.workspace_id,
        projectId: row.project_id,
      };
      const lock = await tx.execute(
        sql`select 1 where pg_try_advisory_xact_lock(hashtextextended(${scope.workspaceId},0))`,
      );
      if (!lock.rows.length) return;
      await setScope(tx, row.actor_id, scope.workspaceId, scope.projectId, "");
      const [grant] = await tx
        .update(grants)
        .set({ nextAt: sql`now()+interval '1 minute'` })
        .where(
          and(
            eq(grants.id, row.id),
            isNull(grants.stoppedAt),
            sql`next_at<=now()`,
          ),
        )
        .returning();
      if (!grant || (await busy(tx, scope))) return;
      const launch = await contentAuthorization(tx, scope);
      if (!launch.active || launch.grantId !== grant.launchId) return;
      const health = await checkResearchHealth(tx, scope);
      if (!health.pausedAt) await reserve(tx, scope, grant);
    });
  }
}
