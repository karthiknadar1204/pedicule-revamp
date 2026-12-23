import {
  canonicalPage,
  sourceDomain,
  trackedAction,
  type Deployment,
  type TrackedAction,
} from "@repo/contracts";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { actions, deployments, experiments } from "./action-schema";
import { pageVersions } from "./page-schema";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";
import { tasks } from "./task-schema";
import { inspectionStatus } from "./verify-delivery";

function directUrl(original: string, final: string | null) {
  if (!final || original === final) return null;
  const url = canonicalPage(final);
  if (
    !url ||
    new URL(url).search ||
    sourceDomain(new URL(url).hostname) !==
      sourceDomain(new URL(original).hostname)
  )
    return null;
  return url;
}

export async function assignees(tx: Tx, scope: ProviderScope) {
  const { rows } = await tx.execute<{ id: string; name: string }>(
    sql`select * from pedicule.action_owners(${scope.workspaceId},${scope.projectId})`,
  );
  return rows;
}

export async function loadActions(
  tx: Tx,
  scope: ProviderScope,
  actionId?: string,
): Promise<TrackedAction[]> {
  const rows = await tx
    .select({
      action: actions,
      observedAt: pageVersions.observedAt,
      status: tasks.status,
      audit: pageVersions.data,
      redirected: sql<boolean>`exists(select 1 from redirects r where r.version_id=${pageVersions.id})`,
    })
    .from(actions)
    .leftJoin(
      tasks,
      and(
        matches(scope, tasks),
        eq(tasks.id, sql`(actions.inspection->>'taskId')::uuid`),
      ),
    )
    .leftJoin(
      pageVersions,
      and(matches(scope, pageVersions), eq(pageVersions.id, tasks.id)),
    )
    .where(
      and(
        matches(scope, actions),
        actionId ? eq(actions.id, actionId) : ne(actions.status, "returned"),
      ),
    )
    .orderBy(desc(actions.acceptedAt));
  if (!rows.length) return [];
  const attempts = await tx
    .select({
      id: deployments.id,
      actionId: deployments.actionId,
      url: deployments.url,
      publishedAt: deployments.publishedAt,
      verifiedAt: deployments.verifiedAt,
      afterId: deployments.afterId,
      proof: deployments.proof,
      startedAt: experiments.startedAt,
      endedAt: experiments.endedAt,
      readings: sql<
        Deployment["readings"]
      >`coalesce((select jsonb_agg(r.data order by r.observed_at desc) from outcome_readings r where r.experiment_id=${experiments.id}), '[]')`,
    })
    .from(deployments)
    .leftJoin(experiments, eq(experiments.deploymentId, deployments.id))
    .where(
      and(
        matches(scope, deployments),
        actionId ? eq(deployments.actionId, actionId) : undefined,
      ),
    )
    .orderBy(desc(deployments.publishedAt));
  const result: TrackedAction[] = [];
  for (const row of rows) {
    const { action, observedAt } = row;
    const { plan, inspection, acceptedAt } = action;
    result.push(
      trackedAction.parse({
        ...action,
        ...plan,
        acceptedAt: acceptedAt.toISOString(),
        inspection: inspection && {
          ...inspection,
          state: inspectionStatus(row),
          directUrl:
            row.audit?.status === "ready"
              ? directUrl(inspection.url, row.audit.finalUrl)
              : null,
          observedAt: observedAt?.toISOString() ?? null,
        },
        deployments: attempts
          .filter((d) => d.actionId === action.id)
          .map((d) => ({
            ...d,
            ...d.proof,
            publishedAt: d.publishedAt.toISOString(),
            verifiedAt: d.verifiedAt.toISOString(),
            startedAt: d.startedAt?.toISOString() ?? null,
            endedAt: d.endedAt?.toISOString() ?? null,
          })),
      }),
    );
  }
  return result;
}
