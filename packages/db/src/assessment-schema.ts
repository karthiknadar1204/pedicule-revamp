import type { Funding } from "@repo/contracts";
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
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { analysisVersions } from "./analysis-schema";
import { projects } from "./workspace-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const time = (name: string) => timestamp(name, { withTimezone: true });

export const assessmentApprovals = pgTable(
  "assessment_approvals",
  {
    ...scope(),
    id: uuid("id").notNull(),
    actorId: text("actor_id").notNull(),
    actorName: text("actor_name").notNull(),
    funding: text("funding").$type<Funding>().notNull(),
    mode: text("mode").$type<"saved" | "future">().notNull(),
    quantity: integer("quantity").notNull(),
    modelPin: jsonb("model_pin").$type<import("@repo/contracts").ModelPin>(),
    unitMicros: integer("unit_micros").notNull(),
    signature: text("signature").notNull(),
    createdAt: time("created_at").defaultNow().notNull(),
    stoppedAt: time("stopped_at"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.id] }),
    foreignKey({
      name: "assessment_scope",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    uniqueIndex("active_assessment_approval")
      .on(t.workspaceId, t.projectId, t.funding)
      .where(sql`mode='future' AND stopped_at IS NULL`),
    check(
      "assessment_approval_limits",
      sql`mode in ('saved','future') and quantity between 1 and 1000 and unit_micros>0 and funding in ('trial','customer','managed')`,
    ),
  ],
).enableRLS();

export const assessmentJobs = pgTable(
  "assessment_jobs",
  {
    ...scope(),
    id: uuid("id").primaryKey().defaultRandom(),
    approvalId: uuid("approval_id").notNull(),
    answerId: uuid("answer_id").notNull(),
    revision: integer("revision").notNull(),
    createdAt: time("created_at").defaultNow().notNull(),
    finishedAt: time("finished_at"),
    error: text("error"),
  },
  (t) => [
    foreignKey({
      name: "assessment_approval",
      columns: [t.workspaceId, t.projectId, t.approvalId],
      foreignColumns: [
        assessmentApprovals.workspaceId,
        assessmentApprovals.projectId,
        assessmentApprovals.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "assessment_revision",
      columns: [t.workspaceId, t.projectId, t.answerId, t.revision],
      foreignColumns: [
        analysisVersions.workspaceId,
        analysisVersions.projectId,
        analysisVersions.answerId,
        analysisVersions.revision,
      ],
    }).onDelete("cascade"),
    index("assessment_dispatch")
      .on(t.createdAt)
      .where(sql`finished_at is null`),
    index("assessment_history").on(t.workspaceId, t.projectId, t.approvalId),
    uniqueIndex("pending_assessment")
      .on(t.answerId)
      .where(sql`finished_at is null`),
  ],
).enableRLS();
