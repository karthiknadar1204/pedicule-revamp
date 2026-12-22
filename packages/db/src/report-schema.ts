import type { Metrics, ReportRecord, VisibilityReport } from "@repo/contracts";
import {
  date,
  foreignKey,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});

export const reportSnapshots = pgTable(
  "report_snapshots",
  {
    ...scope(),
    id: uuid("id").primaryKey(),
    fingerprint: text("fingerprint").notNull(),
    report: jsonb("report").$type<VisibilityReport>().notNull(),
    current: jsonb("current_records").$type<ReportRecord[]>().notNull(),
    previous: jsonb("previous_records").$type<ReportRecord[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("report_snapshot_scope").on(t.workspaceId, t.projectId, t.id),
    unique("report_content").on(t.workspaceId, t.projectId, t.fingerprint),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const dailyReports = pgTable(
  "report_daily",
  {
    ...scope(),
    version: text("version").notNull(),
    timeZone: text("time_zone").notNull(),
    day: date("day").notNull(),
    stamp: text("stamp").notNull(),
    metrics: jsonb("metrics").$type<Metrics>().notNull(),
    records: jsonb("records").$type<ReportRecord[]>().notNull(),
    builtAt: timestamp("built_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.projectId, t.version, t.timeZone, t.day],
    }),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
  ],
).enableRLS();
