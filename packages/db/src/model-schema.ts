import type {
  ExecutionRole,
  ModelAttempt,
  ModelPlan,
  ModelTask,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";

export const modelExecutions = pgTable(
  "model_executions",
  {
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    requestKey: uuid("request_key").notNull(),
    requesterId: text("requester_id").notNull(),
    role: text("role").$type<ExecutionRole>().notNull(),
    plan: jsonb("plan").$type<ModelPlan>().notNull(),
    task: jsonb("task").$type<ModelTask>().notNull(),
    attempts: jsonb("attempts").$type<ModelAttempt[]>().notNull(),
    status: text("status")
      .$type<"running" | "completed" | "failed" | "uncertain">()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.requestKey] }),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("model_history").on(t.workspaceId, t.projectId, t.role, t.createdAt),
    uniqueIndex("model_inflight")
      .on(t.workspaceId, t.projectId, t.role)
      .where(sql`status='running'`),
    check(
      "model_execution_status",
      sql`status in ('running','completed','failed','uncertain') and jsonb_typeof(attempts)='array'`,
    ),
  ],
).enableRLS();
