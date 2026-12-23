import type { NotificationSettings } from "@repo/contracts";
import { and, desc, eq, gte, isNull, or, sql } from "drizzle-orm";
import { insightPeriod } from "./detect-insights";
import { analyzeAlerts } from "./alert-analysis";
import {
  alertEvents,
  deliveries,
  reportEditions,
  reportQueue,
  subscriptions,
} from "./notification-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { finalizeReports, type Edition } from "./report-editions";
import type { Tx } from "./tenant";

type Subscriber = typeof subscriptions.$inferSelect;
type Event = typeof alertEvents.$inferSelect;
type Notice = Pick<
  typeof deliveries.$inferInsert,
  "key" | "subject" | "body" | "reportId" | "alertIds"
>;
const week = 7 * 86400000;
export const channels = ["email", "slack"] as const;

export async function preferences(
  tx: Tx,
  scope: ProviderScope,
  userId: string | undefined,
) {
  const rows = await tx
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.workspaceId, scope.workspaceId),
        or(
          isNull(subscriptions.projectId),
          eq(subscriptions.projectId, scope.projectId),
        ),
        userId ? eq(subscriptions.userId, userId) : undefined,
      ),
    )
    .orderBy(desc(subscriptions.projectId));
  return rows;
}

export function summary(editions: Edition[], key: string): Notice {
  const one = editions.length === 1 ? editions[0] : null;
  const heading = one
    ? (one.revision > 1 ? "Corrected " : "") +
      (one.data.partial ? "Partial report" : "Check report")
    : editions.length + " check reports";
  const count = (field: "answered" | "total" | "mentioned" | "cited") =>
    editions.reduce((n, r) => n + r.data[field], 0);
  const eligible = editions.reduce(
    (sum, edition) =>
      sum +
      edition.data.targets.filter((target) => target.cited !== null).length,
    0,
  );
  const partial = editions.filter((r) => r.data.partial).length;
  return {
    key,
    subject: heading,
    reportId: one?.id ?? null,
    alertIds: [],
    body:
      `${count("answered")} of ${count("total")} checks answered · ${count("mentioned")} with brand mentions · ${eligible ? count("cited") + " of " + eligible + " eligible answers cited the site" : "No answers had complete citation data"}.` +
      (!one && partial ? " " + partial + " partial reports." : ""),
  };
}
export async function queueNotice(
  tx: Tx,
  scope: ProviderScope,
  recipient: Subscriber,
  notice: Notice,
  manual: boolean,
) {
  for (const channel of channels) {
    if (!recipient.settings[channel]) continue;
    const row = { ...scope, ...notice, userId: recipient.userId, channel };
    const result = await tx
      .insert(deliveries)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: deliveries.id });
    if (manual && !result.length) {
      await tx
        .update(deliveries)
        .set({ status: "pending", reason: null, dueAt: new Date() })
        .where(
          and(
            matches(scope, deliveries),
            eq(deliveries.userId, row.userId),
            eq(deliveries.key, row.key),
            eq(deliveries.channel, channel),
            eq(deliveries.status, "failed"),
            isNull(deliveries.externalId),
          ),
        );
    }
  }
}

async function scanAlerts(tx: Tx, scope: ProviderScope, now: Date) {
  const assessments = await analyzeAlerts(tx, scope, {
    through: now,
    timeZone: (await insightPeriod(tx, scope)).timeZone,
    threshold: 15,
  });
  const open = await tx
    .select()
    .from(alertEvents)
    .where(
      and(
        matches(scope, alertEvents),
        or(
          isNull(alertEvents.resolvedAt),
          gte(alertEvents.createdAt, new Date(now.getTime() - week)),
        ),
      ),
    );
  const increased: Event[] = [];
  const current = assessments.filter((a) => a.active);
  for (const event of open) {
    if (event.resolvedAt) continue;
    const live = current.find((a) => a.key === event.key);
    if (!live)
      await tx
        .update(alertEvents)
        .set({ resolvedAt: now })
        .where(eq(alertEvents.id, event.id));
    else if (live.detail !== event.detail || live.title !== event.title) {
      if (live.drop !== null && event.drop !== null && live.drop > event.drop)
        increased.push({ ...event, ...live });
      await tx
        .update(alertEvents)
        .set({ title: live.title, detail: live.detail, drop: live.drop })
        .where(eq(alertEvents.id, event.id));
    }
  }
  const fresh = current.filter((a) => !open.some((e) => e.key === a.key));
  if (!fresh.length) return increased;
  const inserted = await tx
    .insert(alertEvents)
    .values(
      fresh.map((a) => ({
        ...scope,
        key: a.key,
        title: a.title,
        detail: a.detail,
        kind: a.kind,
        drop: a.drop,
        createdAt: now,
      })),
    )
    .returning();
  return [...increased, ...inserted];
}

async function queueAlerts(
  tx: Tx,
  scope: ProviderScope,
  subscriber: Subscriber,
  events: Event[],
) {
  if (!subscriber.settings.alerts || !events.length) return;
  const previous = await tx
    .select({ ids: deliveries.alertIds })
    .from(deliveries)
    .where(
      and(
        matches(scope, deliveries),
        eq(deliveries.userId, subscriber.userId),
        gte(deliveries.createdAt, subscriber.createdAt),
        sql`cardinality(${deliveries.alertIds})>0`,
      ),
    );
  const sent = new Set(previous.flatMap((row) => row.ids));
  for (const performance of [true, false]) {
    const relevant = events.filter(
      (e) =>
        e.createdAt >= subscriber.createdAt &&
        !sent.has(e.id) &&
        (performance
          ? e.drop !== null && e.drop > subscriber.settings.threshold
          : e.drop === null),
    );
    if (!relevant.length) continue;
    const alertIds = relevant.map((e) => e.id).sort();
    await queueNotice(
      tx,
      scope,
      subscriber,
      {
        key: "alerts:" + alertIds.join(","),
        subject: performance ? "Performance alert" : "Collection alert",
        body: relevant
          .map((a) => a.title)
          .join(" · ")
          .slice(0, 800),
        alertIds,
        reportId: null,
      },
      false,
    );
  }
}

function period(date: Date, settings: NotificationSettings) {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: settings.timeZone,
  }).format(date);
  const day = Date.parse(local) / 86400000;
  return settings.frequency === "weekly" ? Math.floor((day + 3) / 7) : day;
}

async function queueReports(
  tx: Tx,
  scope: ProviderScope,
  recipient: Subscriber,
  rows: Edition[],
  now: Date,
) {
  const { settings } = recipient;
  if (settings.frequency === "off") return;
  const current = period(now, settings);
  const digest = new Map<string, Edition>();
  for (const row of rows) {
    if (
      row.createdAt < recipient.createdAt ||
      (row.revision === 1 && row.startedAt < recipient.createdAt)
    )
      continue;
    if (settings.frequency === "immediate") {
      if (row.createdAt.getTime() !== now.getTime()) continue;
      await queueNotice(
        tx,
        scope,
        recipient,
        summary([row], "report:" + row.id),
        false,
      );
    } else if (
      period(row.createdAt, settings) === current - 1 &&
      !digest.has(row.groupId)
    )
      digest.set(row.groupId, row);
  }
  if (digest.size)
    await queueNotice(
      tx,
      scope,
      recipient,
      summary([...digest.values()], settings.frequency + ":" + (current - 1)),
      false,
    );
}

export async function planNotifications(
  tx: Tx,
  scope: ProviderScope,
  now: Date,
  trigger: "timer" | "manual",
) {
  const lock = sql`hashtextextended(${scope.projectId},2)`;
  if (trigger === "manual") {
    await tx.execute(sql`select pg_advisory_xact_lock(${lock})`);
  } else {
    const { rows } = await tx.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock(${lock}) as acquired`,
    );
    if (!rows[0]?.acquired) return;
  }
  const [pending] = await tx
    .select({ dueAt: reportQueue.dueAt, version: sql<string>`xmin::text` })
    .from(reportQueue)
    .where(matches(scope, reportQueue));
  if (trigger === "timer" && (!pending || pending.dueAt > now)) return;
  await tx.execute(sql`set local statement_timeout = '15s'`);
  const due = await finalizeReports(tx, scope, now);
  const alerts = await scanAlerts(tx, scope, now);
  await tx.execute(sql`set local statement_timeout = default`);
  const all = await preferences(tx, scope, undefined);
  const recipients = [
    ...new Map(all.map((row) => [row.userId, row])).values(),
  ].filter((r) => r.settings.email || r.settings.slack);
  const digest = recipients.some((r) =>
    ["daily", "weekly"].includes(r.settings.frequency),
  );
  const reports = recipients.some((r) => r.settings.frequency !== "off")
    ? await tx
        .select()
        .from(reportEditions)
        .where(
          and(
            matches(scope, reportEditions),
            gte(
              reportEditions.createdAt,
              digest ? new Date(now.getTime() - 2 * week) : now,
            ),
          ),
        )
        .orderBy(desc(reportEditions.createdAt), desc(reportEditions.revision))
    : [];
  for (const recipient of recipients) {
    await queueAlerts(tx, scope, recipient, alerts);
    await queueReports(tx, scope, recipient, reports, now);
  }
  const wake = Math.min(
    due?.getTime() ?? Infinity,
    now.getTime() + (recipients.length ? 15 * 60000 : 86400000),
  );
  const dueAt = new Date(wake);
  if (!pending) {
    await tx
      .insert(reportQueue)
      .values({ ...scope, dueAt })
      .onConflictDoNothing();
    return;
  }
  // A newer check may have requested another pass while this report was being built.
  await tx
    .update(reportQueue)
    .set({ dueAt })
    .where(
      and(matches(scope, reportQueue), sql`xmin::text=${pending.version}`),
    );
}
