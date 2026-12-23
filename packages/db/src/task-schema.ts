import type { SummaryPeriod, SummaryResult, Task } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth-schema";
import { projects } from "./workspace-schema";

const time = (name: string) => timestamp(name, { withTimezone: true });
const due = () => time("next_attempt_at").notNull().defaultNow();

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    requesterId: text("requester_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    requestKey: uuid("request_key").notNull(),
    kind: text("kind")
      .$type<
        | "summary"
        | "site_read"
        | "verification"
        | "page_audit"
        | "site_crawl"
        | "content_launch"
      >()
      .notNull()
      .default("summary"),
    challengeId: uuid("challenge_id"),
    period: text("period").$type<SummaryPeriod>().notNull(),
    status: text("status").$type<Task["status"]>().notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    leaseUntil: time("lease_until"),
    nextAttemptAt: due(),
    lastError: text("last_error"),
    result: jsonb("result").$type<SummaryResult>(),
    createdAt: time("created_at").defaultNow().notNull(),
    finishedAt: time("finished_at"),
  },
  (t) => [
    check(
      "task_kind",
      sql`${t.kind} in ('summary','site_read','verification','page_audit','site_crawl','content_launch') and (${t.kind} = 'verification') = (${t.challengeId} is not null)`,
    ),
    uniqueIndex("one_active_site_crawl")
      .on(t.workspaceId, t.projectId)
      .where(
        sql`${t.kind}='site_crawl' and ${t.status} in ('queued','running')`,
      ),
    unique("task_project_id").on(t.workspaceId, t.projectId, t.id),
    unique("task_request").on(t.requesterId, t.requestKey),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("task_project_idx").on(
      t.workspaceId,
      t.projectId,
      t.requesterId,
      t.createdAt,
    ),
    index("task_expiry_idx")
      .on(t.leaseUntil)
      .where(sql`${t.status} = 'running'`),
    check("summary_period", sql`${t.period} in ('all','30d')`),
    check(
      "task_state",
      sql`${t.status} in ('queued','running','completed','cancelled','review')
    and (${t.status} = 'running') = (${t.leaseUntil} is not null)
    and (${t.status} = 'completed') = (${t.result} is not null)
    and (${t.status} in ('completed','cancelled','review')) = (${t.finishedAt} is not null)`,
    ),
  ],
).enableRLS();

const taskId = () =>
  uuid("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" });

export const taskAttempts = pgTable(
  "task_attempts",
  {
    taskId: taskId(),
    claimVersion: integer("claim_version").notNull(),
    startedAt: time("started_at").defaultNow().notNull(),
    finishedAt: time("finished_at"),
    error: text("error"),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.claimVersion] })],
).enableRLS();

export const outbox = pgTable(
  "outbox",
  {
    taskId: taskId().primaryKey(),
    version: integer("version").notNull().default(0),
    failures: integer("failures").notNull().default(0),
    nextAttemptAt: due(),
    leaseUntil: time("lease_until"),
    sentAt: time("sent_at"),
    lastError: text("last_error"),
  },
  (t) => [index("outbox_due_idx").on(t.nextAttemptAt)],
).enableRLS();
