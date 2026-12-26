import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  type ModelPin,
  assessmentOverview,
  extractMentions,
  MENTION_RULE,
  type AssessmentApprovalInput,
  type AssessmentInput,
  type CurrentUser,
  type MentionEntity,
  type MentionReview,
} from "@repo/contracts";
import { and, eq, isNull, sql } from "drizzle-orm";
import { analysisVersions } from "./analysis-schema";
import {
  assessmentApprovals as approvals,
  assessmentJobs as jobs,
} from "./assessment-schema";
import { assessmentRoute } from "./automation";
import { matches, type ProviderScope } from "./provider-targets";
import { required, WorkspaceError, type Tx } from "./tenant";
import { spendingAccess } from "./provider-access";
import type { Database } from "./index";

type Candidate = {
  answerId: string;
  revision: number;
  reviews: MentionReview[];
  entities: MentionEntity[];
  text: string;
  createdAt: string;
};

async function candidates(
  tx: Tx,
  scope: ProviderScope,
  cursor: Candidate | undefined,
) {
  const { rows } = await tx.execute<Candidate>(sql`
    select a.id as "answerId", c.created_at::text as "createdAt", v.revision, v.entities, v.reviews,
      a.data->>'text' as text
    from answers a join checks c on c.id=a.check_id
    cross join lateral (
      select revision, entities, reviews, status from analysis_versions
      where answer_id=a.id order by revision desc limit 1
    ) v
    where a.workspace_id=${scope.workspaceId} and a.project_id=${scope.projectId}
      and c.input->>'purpose'='measurement' and c.outcome='answered' and v.status='ready'
      and not exists(select from analysis_versions x where x.answer_id=a.id and x.assessment_id is not null)
      and not exists(select from assessment_jobs j where j.answer_id=a.id and j.finished_at is null)
      ${cursor ? sql`and (c.created_at,a.id)<(${cursor.createdAt}::timestamptz,${cursor.answerId}::uuid)` : sql.empty()}
    order by c.created_at desc,a.id desc limit 200`);
  return rows;
}

const digest = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");

async function history(tx: Tx, scope: ProviderScope) {
  const { rows } = await tx.execute(sql`
    select g.id,g.mode,g.funding,g.quantity,g.actor_name as "actorName",
      g.created_at as "createdAt",g.stopped_at is not null as stopped,
      g.unit_micros*g.quantity as "maximumMicros",
      count(*) filter(where c.status='completed' and scored)::int completed,
      count(*) filter(where j.id is not null and (j.finished_at is null or c.status in ('queued','submitting','waiting','analyzing')))::int pending,
      count(*) filter(where j.error is not null or c.status='canceled' or c.outcome='skipped')::int skipped,
      count(*) filter(where (c.status in ('failed','unresolved') and c.outcome is distinct from 'skipped')
        or (c.status='completed' and not scored))::int as unknown,
      coalesce(sum(c.cost_micros),0)::int as "spentMicros",
      array_remove(array_agg(distinct coalesce(j.error,c.error)),null) errors
    from assessment_approvals g
    left join assessment_jobs j on (j.workspace_id,j.project_id,j.approval_id)=(g.workspace_id,g.project_id,g.id)
    left join analysis_versions v on v.answer_id=j.answer_id and v.revision=j.revision and v.assessment_key=j.id
    left join checks c on c.id=v.assessment_id
    cross join lateral (select exists(
      select from judgments x where x.answer_id=v.answer_id and x.revision=v.revision
      and (x.data->>'tone'<>'unknown' or x.data->>'recommended' is not null)
    ) as scored) s
    where g.workspace_id=${scope.workspaceId} and g.project_id=${scope.projectId}
    group by g.workspace_id,g.project_id,g.id order by g.created_at desc`);
  return rows.map((row) => ({
    ...row,
    createdAt: new Date(String(row.createdAt)).toISOString(),
  }));
}

export function automaticAssessments(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  catalog: (tx: Tx) => Promise<MentionEntity[]>,
  vault: boolean,
  reserve: (
    tx: Tx,
    id: string,
    input: AssessmentInput,
    auto: boolean,
    pin?: ModelPin,
  ) => Promise<string | null>,
) {
  const { workspaceId, projectId } = scope;
  const access = spendingAccess(database, actor, workspaceId, projectId);

  async function options(tx: Tx) {
    const connection = vault && (await assessmentRoute(tx, scope));
    if (!connection) return [];
    const selected: Candidate[] = [];
    let cursor: Candidate | undefined;
    let entities: MentionEntity[] = [];
    while (selected.length < 100) {
      const rows = await candidates(tx, scope, cursor);
      if (!rows.length) break;
      if (!cursor) entities = await catalog(tx);
      for (const row of rows) {
        if (
          extractMentions(row.text, entities, row.reviews).some(
            (m) => !m.review && m.kind !== "domain",
          )
        )
          selected.push(row);
        if (selected.length === 100) break;
      }
      if (rows.length < 200) break;
      cursor = rows.at(-1);
    }
    return [
      {
        quote: connection.quote,
        pin: connection.pin,
        funding: "customer",
        entities,
        selected,
        eligible: selected.length,
        selection: digest([
          connection.quote.proof,
          entities,
          selected.map((r) => [r.answerId, r.revision]),
        ]),
      },
    ];
  }

  function overview() {
    return access("spend.read", async (tx) =>
      assessmentOverview.parse({
        options: await options(tx),
        approvals: await history(tx, scope),
        evidence: (
          await tx.execute(sql`
         select a.check_id as "checkId",j.revision,j.data as judgment
         from judgments j
         join answers a on a.id=j.answer_id
         join analysis_versions v on v.answer_id=j.answer_id and v.revision=j.revision
         join checks c on c.id=v.assessment_id
         where j.workspace_id=${workspaceId} and j.project_id=${projectId}
         order by c.finished_at desc,j.answer_id,j.position limit 100`)
        ).rows,
      }),
    );
  }

  function approve(input: AssessmentApprovalInput) {
    return access("spend.write", async (tx) => {
      const { mode, funding, quantity, requestKey: id, selection } = input;
      const signature = digest([
        mode,
        funding,
        quantity,
        selection,
        input.proof,
      ]);
      const [previous] = await tx
        .select()
        .from(approvals)
        .where(and(matches(scope, approvals), eq(approvals.id, id)));
      if (previous) {
        if (previous.actorId !== actor.id || previous.signature !== signature)
          throw new WorkspaceError(409, "REQUEST_CONFLICT");
        return { id };
      }
      const [option] = await options(tx);
      if (!option || funding !== "customer")
        throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
      if (
        mode === "saved" &&
        (option.selection !== selection || option.eligible !== quantity)
      )
        throw new WorkspaceError(409, "QUOTE_CHANGED");

      if (
        (mode === "future" || input.proof !== undefined) &&
        input.proof !== option.quote.proof
      )
        throw new WorkspaceError(409, "QUOTE_CHANGED");
      const inserted = await tx
        .insert(approvals)
        .values({
          ...scope,
          id,
          signature,
          quantity,
          mode,
          funding,
          actorId: actor.id,
          actorName: actor.name,
          modelPin: option.pin,
          unitMicros: option.quote.unitMicros,
        })
        .onConflictDoNothing()
        .returning({ id: approvals.id });
      if (!inserted.length) throw new WorkspaceError(409, "ASSESSMENT_ACTIVE");
      if (mode === "future") return { id };

      const { entities, selected } = option;
      const revisions = selected
        .filter((row) => !isDeepStrictEqual(row.entities, entities))
        .map((row) => ({
          ...scope,
          actorId: actor.id,
          answerId: row.answerId,
          revision: row.revision + 1,
          reviews: row.reviews,
          rule: MENTION_RULE,
          requestKey: id,
          entities,
        }));
      if (revisions.length) await tx.insert(analysisVersions).values(revisions);
      const changed = new Set(revisions.map((r) => r.answerId));
      await tx.insert(jobs).values(
        selected.map(({ answerId, revision }) => ({
          ...scope,
          approvalId: id,
          answerId,
          revision: changed.has(answerId) ? revision + 1 : revision,
        })),
      );
      return { id };
    });
  }

  async function stopApproval(tx: Tx, id: string, error: string) {
    const now = new Date();
    const [row] = await tx
      .update(approvals)
      .set({ stoppedAt: now })
      .where(
        and(
          matches(scope, approvals),
          eq(approvals.id, id),
          isNull(approvals.stoppedAt),
        ),
      )
      .returning({ id: approvals.id });
    required(row);
    await tx
      .update(jobs)
      .set({ finishedAt: now, error })
      .where(
        and(
          matches(scope, jobs),
          eq(jobs.approvalId, id),
          isNull(jobs.finishedAt),
        ),
      );
    await tx.execute(sql`
        select pedicule.cancel_check(j.workspace_id,j.project_id,c.id,true)
        from assessment_jobs j join analysis_versions v
         on v.answer_id=j.answer_id and v.revision=j.revision and v.assessment_key=j.id
        join checks c on c.id=v.assessment_id
        where j.workspace_id=${workspaceId} and j.project_id=${projectId} and j.approval_id=${id}
         and c.input->>'purpose'='assessment' and c.status='queued'`);
    return { id };
  }

  function stop(id: string) {
    return access("spend.write", (tx) => stopApproval(tx, id, "STOPPED"));
  }

  function dispatch(id: string) {
    return access("spend.write", async (tx) => {
      const [row] = await tx
        .select({
          job: jobs,
          approval: approvals,
          total: sql<number>`(select count(*)::int from assessment_jobs j where j.workspace_id=${workspaceId} and j.project_id=${projectId} and j.approval_id=${approvals.id})`,
        })
        .from(jobs)
        .innerJoin(
          approvals,
          and(matches(scope, approvals), eq(approvals.id, jobs.approvalId)),
        )
        .where(
          and(
            matches(scope, jobs),
            eq(jobs.id, id),
            isNull(jobs.finishedAt),
            eq(approvals.actorId, actor.id),
            isNull(approvals.stoppedAt),
          ),
        );
      if (!row) return;
      const { job, approval } = row;
      const pin = approval.modelPin;
      if (
        !pin ||
        approval.funding !== "customer" ||
        row.total > approval.quantity
      ) {
        await stopApproval(tx, approval.id, "QUOTE_CHANGED");
        return;
      }
      const route = await assessmentRoute(tx, scope, pin);
      if (!route || route.quote.unitMicros !== approval.unitMicros) {
        await stopApproval(
          tx,
          approval.id,
          route ? "QUOTE_CHANGED" : "CONNECTION_UNAVAILABLE",
        );
        return;
      }
      let error: string | null;
      try {
        error = await reserve(
          tx,
          job.answerId,
          {
            requestKey: id,
            revision: job.revision,
            proof: route.quote.proof,
          },
          true,
          pin,
        );
      } catch (e) {
        if (!(e instanceof WorkspaceError)) throw e;
        error = e.code;
      }
      await tx
        .update(jobs)
        .set({ error, finishedAt: new Date() })
        .where(and(matches(scope, jobs), eq(jobs.id, id)));
    });
  }
  return { approve, overview, stop, dispatch };
}
