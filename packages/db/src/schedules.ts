import { isDeepStrictEqual } from "node:util";
import {
  nextDates,
  schedule,
  type ScheduleInput,
  type ScheduleAction,
  type Timing,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import { required, WorkspaceError, type Tx } from "./tenant";
import { serviceGrants } from "./workspace-schema";
import { siteProfiles } from "./site-schema";
import { holds, quotes } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { schedules, type PlannedQuestion } from "./schedule-schema";

type Quote = typeof quotes.$inferSelect;

export async function scheduleAccess(tx: Tx, scope: ProviderScope) {
  const [site] = await tx
    .select({
      hostname: siteProfiles.hostname,
      timeZone: siteProfiles.timeZone,
      permission: serviceGrants.projectId,
      verified: sql<boolean>`pedicule.host_verified(${scope.workspaceId},${scope.projectId},${siteProfiles.hostname})`,
    })
    .from(siteProfiles)
    .leftJoin(serviceGrants, matches(scope, serviceGrants))
    .where(matches(scope, siteProfiles));
  return site;
}

async function permission(tx: Tx, scope: ProviderScope) {
  const site = await scheduleAccess(tx, scope);
  if (!site?.permission || !site.verified)
    throw new WorkspaceError(409, "MONITORING_REQUIRED");
  return { hostname: site.hostname };
}

export async function scheduleList(tx: Tx, scope: ProviderScope, id?: string) {
  const items = await tx
    .select({
      id: schedules.id,
      timing: schedules.timing,
      status: schedules.status,
      missed: schedules.missed,
      nextDueAt: schedules.nextDueAt,
      capMicros: schedules.capMicros,
      reason: schedules.reason,
      data: quotes.data,
      occurrences: sql`(select coalesce(jsonb_agg(jsonb_build_object('dueAt',o.due_at,'startedAt',o.started_at,'status',o.status,'reason',o.reason,'checkId',o.check_id,'progress',pedicule.run_progress(c.comparison_id)) order by o.due_at desc),'[]') from
 (select * from schedule_occurrences so where so.workspace_id=${scope.workspaceId} and so.project_id=${scope.projectId} and so.schedule_id=${schedules.id} order by due_at desc limit 12) o
 left join checks c on o.check_id=c.id and c.workspace_id=o.workspace_id and c.project_id=o.project_id)`,
    })
    .from(schedules)
    .innerJoin(
      quotes,
      and(matches(scope, quotes), eq(quotes.id, schedules.quoteId)),
    )
    .where(
      and(matches(scope, schedules), id ? eq(schedules.id, id) : undefined),
    )
    .orderBy(desc(schedules.approvedAt));
  return items.map(({ data, nextDueAt, ...item }) =>
    schedule.parse({
      ...item,
      nextDueAt: nextDueAt?.toISOString() ?? null,
      planned: data.planned,
      targets: data.targets.map((t) => t.assistant),
      setVersion: data.setVersion,
      markets: data.plan.markets,
      repeats: data.plan.repeats,
    }),
  );
}

function nextRun(timing: Timing) {
  return new Date(required(nextDates(timing, new Date(), 1)[0]));
}

export async function saveSchedule(
  tx: Tx,
  scope: ProviderScope,
  ownerId: string,
  quote: Quote,
  input: ScheduleInput,
  plan: () => Promise<PlannedQuestion[]>,
) {
  const { requestKey, quoteId, timing, capMicros, missed } = input;
  const [prior] = await tx
    .select()
    .from(schedules)
    .where(
      and(matches(scope, schedules), eq(schedules.requestKey, requestKey)),
    );
  if (prior) {
    if (
      prior.ownerId !== ownerId ||
      prior.quoteId !== quoteId ||
      capMicros !== prior.capMicros ||
      missed !== prior.missed ||
      !isDeepStrictEqual(prior.timing, timing)
    )
      throw new WorkspaceError(409, "REQUEST_CONFLICT");
    return required((await scheduleList(tx, scope, prior.id))[0]);
  }
  const site = await permission(tx, scope);
  if (quote.data.plan.purpose || quote.data.cost.total !== capMicros)
    throw new WorkspaceError(409, "APPROVAL_CHANGED");
  const [hold] = await tx
    .select({ id: holds.id })
    .from(holds)
    .where(and(matches(scope, holds), eq(holds.quoteId, quoteId)));
  if (hold) throw new WorkspaceError(409, "REQUEST_CONFLICT");
  const template = await plan();
  if (quote.expiresAt.getTime() <= Date.now())
    throw new WorkspaceError(409, "QUOTE_EXPIRED");
  const [row] = await tx
    .insert(schedules)
    .values({
      ...scope,
      ...site,
      ownerId,
      requestKey,
      quoteId,
      timing,
      capMicros,
      missed,
      template,
      nextDueAt: nextRun(timing),
    })
    .onConflictDoNothing()
    .returning({ id: schedules.id });
  if (!row) throw new WorkspaceError(409, "REQUEST_CONFLICT");
  return required((await scheduleList(tx, scope, row.id))[0]);
}

export async function changeSchedule(
  tx: Tx,
  scope: ProviderScope,
  ownerId: string,
  id: string,
  { action }: ScheduleAction,
  validate: (quote: Quote) => Promise<void>,
) {
  const filter = and(matches(scope, schedules), eq(schedules.id, id));
  const [record] = await tx
    .select({ schedule: schedules, quote: quotes })
    .from(schedules)
    .innerJoin(
      quotes,
      and(matches(scope, quotes), eq(quotes.id, schedules.quoteId)),
    )
    .where(filter);
  const { schedule: current, quote } = required(record);
  const status =
    action === "resume" ? "active" : action === "pause" ? "paused" : "canceled";
  if (status === current.status)
    return required((await scheduleList(tx, scope, id))[0]);
  if (current.status === "canceled")
    throw new WorkspaceError(409, "SCHEDULE_CANCELED");
  if (status === "active") {
    const site = await permission(tx, scope);
    if (ownerId !== current.ownerId || site.hostname !== current.hostname)
      throw new WorkspaceError(409, "APPROVAL_CHANGED");
    await validate(quote);
    await tx
      .update(schedules)
      .set({
        ...site,
        status,
        reason: null,
        approvedAt: new Date(),
        nextDueAt: nextRun(current.timing),
      })
      .where(filter);
  } else {
    await tx
      .update(schedules)
      .set({ status, nextDueAt: null, reason: null })
      .where(filter);
  }
  return required((await scheduleList(tx, scope, id))[0]);
}
