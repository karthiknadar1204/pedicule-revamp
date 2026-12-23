import { isDeepStrictEqual } from "node:util";
import { type OutcomeReading } from "@repo/contracts";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  actions,
  deployments,
  experiments,
  outcomeReadings,
} from "./action-schema";
import { measureOutcome, type OutcomeBaseline } from "./outcome-metrics";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

type Campaign = { url: string; promptIds: string[]; title: string };

export async function campaigns(
  tx: Tx,
  scope: ProviderScope,
  actionId: string,
  from: string,
  to: string,
) {
  const { rows } = await tx.execute<Campaign>(sql`
    select d.url,a.plan->'promptIds' as "promptIds",a.plan#>>'{proposal,title}' as title
    from deployments d join actions a on d.action_id=a.id
    where d.workspace_id=${scope.workspaceId} and d.project_id=${scope.projectId}
      and d.action_id<>${actionId} and d.published_at>=${from} and d.published_at<${to}
    order by d.published_at,d.id
  `);
  return rows;
}

function invalidate(reading: OutcomeReading, reason: string): OutcomeReading {
  return {
    ...reading,
    status: "invalid",
    changePoints: null,
    interval: null,
    netPoints: null,
    reasons: [reason, ...reading.reasons],
  };
}

function accountForChanges(
  reading: OutcomeReading,
  baseline: OutcomeBaseline,
  others: Campaign[],
) {
  if (!others.length) return reading;
  const prompts = new Set(baseline.target.promptIds);
  const controls = new Set(baseline.controls.map((r) => r.promptId));
  const messages = others.map(
    (other) =>
      `Other publication during this period · ${other.title} (${other.url})`,
  );
  const result = {
    ...reading,
    reasons: [...new Set([...reading.reasons, ...messages])],
  };
  if (others.some((c) => c.promptIds.some((id) => controls.has(id)))) {
    result.controlPoints = null;
    result.netPoints = null;
    result.reasons.push("Another change affected the comparison questions.");
  }
  if (
    others.some(
      (c) =>
        c.url === baseline.target.url ||
        c.promptIds.some((id) => prompts.has(id)),
    )
  )
    return invalidate(
      result,
      "Another change affected this page or its questions.",
    );
  return result;
}

async function latest(tx: Tx, experimentId: string) {
  const [row] = await tx
    .select({ data: outcomeReadings.data })
    .from(outcomeReadings)
    .where(eq(outcomeReadings.experimentId, experimentId))
    .orderBy(desc(outcomeReadings.observedAt))
    .limit(1);
  return row?.data;
}

async function record(
  tx: Tx,
  scope: ProviderScope,
  experimentId: string,
  data: OutcomeReading,
) {
  await tx
    .insert(outcomeReadings)
    .values({
      ...scope,
      experimentId,
      observedAt: new Date(data.observedAt),
      data,
    });
}

export async function refreshOutcomes(
  tx: Tx,
  scope: ProviderScope,
  actionId?: string,
) {
  const active = await tx
    .select({
      id: experiments.id,
      actionId: actions.id,
      baseline: deployments.baseline,
    })
    .from(experiments)
    .innerJoin(deployments, eq(deployments.id, experiments.deploymentId))
    .innerJoin(actions, eq(actions.id, deployments.actionId))
    .where(
      and(
        matches(scope, experiments),
        isNull(experiments.endedAt),
        eq(actions.status, "tracking"),
        actionId ? eq(actions.id, actionId) : undefined,
      ),
    );
  const now = new Date().toISOString();
  for (const entry of active) {
    const { id, actionId, baseline } = entry;
    const reading = await measureOutcome(tx, scope, baseline, now);
    const others = await campaigns(
      tx,
      scope,
      actionId,
      reading.before.from,
      reading.after.to,
    );
    const data = accountForChanges(reading, baseline, others);
    const prior = await latest(tx, id);
    if (!prior || !isDeepStrictEqual({ ...prior, observedAt: now }, data))
      await record(tx, scope, id, data);
  }
}

export async function endExperiment(
  tx: Tx,
  scope: ProviderScope,
  deploymentId: string,
  change: { publishedAt: string; rollback: boolean } | null,
) {
  const [ended] = await tx
    .update(experiments)
    .set({ endedAt: change ? new Date(change.publishedAt) : new Date() })
    .where(
      and(
        matches(scope, experiments),
        eq(experiments.deploymentId, deploymentId),
        isNull(experiments.endedAt),
      ),
    )
    .returning({ id: experiments.id });
  if (!ended || !change) return;
  const prior = await latest(tx, ended.id);
  if (!prior || Date.parse(prior.after.to) <= Date.parse(change.publishedAt))
    return;
  const reason = change.rollback
    ? "A rollback ended this comparison."
    : "A second publication ended this comparison.";
  await record(tx, scope, ended.id, {
    ...invalidate(prior, reason),
    observedAt: new Date().toISOString(),
  });
}
