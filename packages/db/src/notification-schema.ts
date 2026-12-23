import type {
  NotificationDashboard,
  NotificationSettings,
  ReportEdition,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  type AnyPgColumn,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { projects, workspaces } from "./workspace-schema";
import { user } from "./auth-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const project = (t: { workspaceId: AnyPgColumn; projectId: AnyPgColumn }) =>
  foreignKey({
    columns: [t.workspaceId, t.projectId],
    foreignColumns: [projects.workspaceId, projects.id],
  }).onDelete("cascade");
const recipient = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });
const time = (name: string) => timestamp(name, { withTimezone: true });
const created = () => time("created_at").notNull().defaultNow();
const id = () => uuid("id").primaryKey().defaultRandom();

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id"),
    userId: recipient(),
    settings: jsonb("settings").$type<NotificationSettings>().notNull(),
    createdAt: created(),
  },
  (t) => [
    unique("subscription_preference").on(t.workspaceId, t.userId, t.projectId),
    uniqueIndex("workspace_subscription")
      .on(t.workspaceId, t.userId)
      .where(sql`project_id is null`),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const reportQueue = pgTable(
  "report_queue",
  {
    ...scope(),
    dueAt: time("due_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId] }),
    project(t),
    index("report_queue_due").on(t.dueAt),
  ],
).enableRLS();

export const reportEditions = pgTable(
  "report_editions",
  {
    ...scope(),
    id: id(),
    groupId: uuid("group_id").notNull(),
    revision: integer("revision").notNull(),
    stamp: text("stamp").notNull(),
    startedAt: time("started_at").notNull(),
    createdAt: created(),
    data: jsonb("data")
      .$type<
        Omit<
          ReportEdition,
          "id" | "groupId" | "revision" | "startedAt" | "createdAt"
        >
      >()
      .notNull(),
  },
  (t) => [
    project(t),
    unique("edition_revision").on(
      t.workspaceId,
      t.projectId,
      t.groupId,
      t.revision,
    ),
    index("edition_history").on(t.workspaceId, t.projectId, t.createdAt),
  ],
).enableRLS();

export const alertEvents = pgTable(
  "alert_events",
  {
    ...scope(),
    id: id(),
    key: text("key").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    detail: text("detail").notNull(),
    drop: real("drop"),
    createdAt: created(),
    resolvedAt: time("resolved_at"),
  },
  (t) => [
    project(t),
    uniqueIndex("alert_active")
      .on(t.workspaceId, t.projectId, t.key)
      .where(sql`resolved_at is null`),
    index("alert_history").on(t.workspaceId, t.projectId, t.createdAt),
  ],
).enableRLS();

type Delivery = NotificationDashboard["deliveries"][number];
export const deliveries = pgTable(
  "deliveries",
  {
    ...scope(),
    id: id(),
    userId: recipient(),
    key: text("key").notNull(),
    channel: text("channel").$type<Delivery["channel"]>().notNull(),
    subject: text("subject").notNull(),
    reportId: uuid("report_id"),
    body: text("body").notNull(),
    alertIds: uuid("alert_ids").array().notNull(),
    status: text("status")
      .$type<Delivery["status"]>()
      .notNull()
      .default("pending"),
    reason: text("reason"),
    externalId: text("external_id"),
    createdAt: created(),
    dueAt: time("due_at").notNull().defaultNow(),
    sentAt: time("sent_at"),
  },
  (t) => [
    project(t),
    unique("delivery_once").on(
      t.workspaceId,
      t.projectId,
      t.userId,
      t.channel,
      t.key,
    ),
    unique("delivery_external").on(t.channel, t.externalId),
    index("delivery_pending")
      .on(t.dueAt)
      .where(sql`status in ('pending','sending')`),
    check(
      "delivery_status",
      sql`${t.status} in ('pending','sending','sent','delivered','failed','uncertain','bounced','suppressed')`,
    ),
  ],
).enableRLS();
