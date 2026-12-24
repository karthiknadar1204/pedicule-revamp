import type {
  ArticleReceipt,
  ArticleRevision,
  WritingPlan,
  WritingReport,
  WritingRun,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  uuid,
  pgTable,
  text,
  timestamp,
  integer,
  jsonb,
  check,
  index,
  foreignKey,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { tasks } from "./task-schema";
import { contentBriefs } from "./brief-schema";

const created = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const id = () => uuid("id").primaryKey().defaultRandom();
const brief = () =>
  uuid("brief_id")
    .notNull()
    .references(() => contentBriefs.id, { onDelete: "cascade" });

export const writingGrants = pgTable(
  "writing_grants",
  {
    id: id(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    launchId: uuid("launch_id").notNull(),
    actorId: text("actor_id").notNull(),
    mode: text("mode").$type<Exclude<WritingReport["mode"], "off">>().notNull(),
    method: text("method").$type<WritingRun["method"]>(),
    connectionId: uuid("connection_id"),
    connectionVersion: integer("connection_version"),
    modelRoutes:
      jsonb("model_routes").$type<import("@repo/contracts").ModelPins>(),
    createdAt: created(),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    nextAt: timestamp("next_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "writing_launch",
      columns: [t.workspaceId, t.projectId, t.launchId],
      foreignColumns: [tasks.workspaceId, tasks.projectId, tasks.id],
    }).onDelete("cascade"),
    uniqueIndex("active_writing")
      .on(t.workspaceId, t.projectId)
      .where(sql`stopped_at is null`),
    check(
      "writing_permission",
      sql`(mode='agent' and method is null) or (mode in ('once','monthly') and method is not null and method in ('batch','managed'))`,
    ),
  ],
).enableRLS();
export const writingRuns = pgTable(
  "writing_runs",
  {
    id: id(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => writingGrants.id, { onDelete: "cascade" }),
    briefId: brief(),
    plan: jsonb("plan").$type<WritingPlan>().notNull(),
    researchAt: text("research_at").notNull(),
    period: text("period").notNull(),
    status: text("status")
      .$type<WritingRun["status"]>()
      .notNull()
      .default("planned"),
    reservedMicros: integer("reserved_micros").notNull(),
    spentMicros: integer("spent_micros").notNull().default(0),
    batchId: text("batch_id").unique(),
    error: text("error"),
    receipt: jsonb("receipt").$type<ArticleReceipt>(),
    createdAt: created(),
    nextAt: timestamp("next_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("one_attempt_per_grant").on(t.grantId, t.briefId),
    uniqueIndex("one_writer")
      .on(t.briefId)
      .where(sql`status in ('planned','sending','batch','uncertain')`),
    index("writing_due")
      .on(t.nextAt)
      .where(sql`status in ('planned','sending','batch')`),
    check(
      "writing_progress",
      sql`status in ('planned','sending','batch','uncertain','failed','completed','stopped') and (status in ('planned','sending','batch','uncertain'))=(reserved_micros>0) and spent_micros>=0 and reserved_micros>=0`,
    ),
  ],
).enableRLS();
export const articleRevisions = pgTable(
  "article_revisions",
  {
    id: id(),
    briefId: brief(),
    revision: integer("revision").notNull(),
    data: jsonb("data").$type<ArticleRevision>().notNull(),
    runId: uuid("run_id")
      .unique()
      .references(() => writingRuns.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id"),
    review: jsonb("review"),
    approvedBy: text("approved_by"),
    lease: uuid("lease"),
    dueAt: timestamp("due_at", { withTimezone: true }).defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    createdAt: created(),
  },
  (t) => [
    unique("brief_revision").on(t.briefId, t.revision),
    index("editorial_due")
      .on(t.dueAt)
      .where(sql`due_at is not null`),
    check(
      "article_origin",
      sql`revision>0 and data->>'id'=id::text and data->>'briefId'=brief_id::text and (data->>'revision')::int=revision and
      (run_id is not null)=(data->>'method' in ('managed','batch')) and (agent_id is not null)=(data->>'method'='agent')
      and data->>'method' in ('manual','repair','agent','managed','batch')`,
    ),
  ],
).enableRLS();
