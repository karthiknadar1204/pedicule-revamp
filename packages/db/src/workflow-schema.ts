import type { ModelRole, WorkflowOperation } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";
import { connections, priceVersions } from "./provider-schema";

const time = (name: string) => timestamp(name, { withTimezone: true });
export const operations = pgTable(
  "workflow_operations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    requesterId: text("requester_id").notNull(),
    requestKey: uuid("request_key").notNull(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => connections.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    role: text("role").$type<ModelRole>().notNull(),
    model: text("model").notNull(),
    priceId: text("price_id")
      .notNull()
      .references(() => priceVersions.id),
    mode: text("mode").$type<WorkflowOperation["mode"]>().notNull(),
    status: text("status")
      .$type<WorkflowOperation["status"]>()
      .notNull()
      .default("queued"),
    stage: text("stage")
      .$type<WorkflowOperation["stage"]>()
      .notNull()
      .default("probe"),
    attempts: integer("attempts").notNull().default(0),
    generation: integer("generation").notNull().default(1),
    claim: text("claim"),
    submittedAt: time("submitted_at"),
    responseId: text("response_id"),
    error: text("error"),
    nextAt: time("next_at").defaultNow(),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    unique("workflow_request").on(t.workspaceId, t.projectId, t.requestKey),
    uniqueIndex("workflow_active")
      .on(t.connectionId, t.model, t.mode)
      .where(sql`status in ('queued','running','waiting','uncertain')`),
    index("workflow_due")
      .on(t.nextAt)
      .where(sql`next_at is not null`),
    index("workflow_project").on(t.workspaceId, t.projectId, t.createdAt),
    check(
      "workflow_state",
      sql`status in ('queued','running','waiting','uncertain','cancelled','failed','completed')
 and stage in ('probe','submit','collect','finish') and mode in ('access','test')
 and generation>0 and attempts>=0 and version>0
 and (status in ('queued','running','waiting'))=(next_at is not null)
 and (status='running')=(claim is not null)
 and (status<>'completed' or stage='finish')
 and (submitted_at is null or mode='test')
 and (status<>'uncertain' or submitted_at is not null)`,
    ),
  ],
).enableRLS();
export type Operation = typeof operations.$inferSelect;
