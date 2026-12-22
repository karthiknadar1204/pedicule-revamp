import type {
  RunProgress,
  Schedule,
  Timing,
  Occurrence,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { checks, type FrozenInput } from "./check-schema";
import { quotes, providerWork } from "./provider-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const instant = (name: string) => timestamp(name, { withTimezone: true });

export type PlannedQuestion = {
  input: Omit<FrozenInput, "attemptId" | "repeat">;
  revision: number | null;
};

export const schedules = pgTable(
  "schedules",
  {
    ...scope(),
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id").notNull(),
    hostname: text("hostname").notNull(),
    quoteId: uuid("quote_id").notNull().unique(),
    requestKey: uuid("request_key").notNull(),
    timing: jsonb("timing").$type<Timing>().notNull(),
    missed: text("missed").$type<Schedule["missed"]>().notNull(),
    capMicros: bigint("cap_micros", { mode: "number" }).notNull(),
    template: jsonb("template").$type<PlannedQuestion[]>().notNull(),
    approvedAt: instant("approved_at").notNull().defaultNow(),
    status: text("status")
      .$type<Schedule["status"]>()
      .notNull()
      .default("active"),
    reason: text("reason"),
    nextDueAt: instant("next_due_at"),
  },
  (t) => [
    unique("schedule_scope").on(t.workspaceId, t.projectId, t.id),
    unique("schedule_request").on(t.workspaceId, t.projectId, t.requestKey),
    check(
      "schedule_rules",
      sql`${t.status} in ('active','paused','canceled') and (${t.status}='active')=(${t.nextDueAt} is not null) and ${t.missed} in ('skip','fresh') and ${t.capMicros}>0`,
    ),
    index("schedule_due")
      .on(t.nextDueAt)
      .where(sql`status='active'`),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.quoteId],
      foreignColumns: [quotes.workspaceId, quotes.projectId, quotes.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const scheduleOccurrences = pgTable(
  "schedule_occurrences",
  {
    ...scope(),
    id: uuid("id").primaryKey().defaultRandom(),
    scheduleId: uuid("schedule_id").notNull(),
    dueAt: instant("due_at").notNull(),
    startedAt: instant("started_at"),
    status: text("status").$type<Occurrence["status"]>().notNull(),
    reason: text("reason"),
    checkId: uuid("check_id").unique(),
  },
  (t) => [
    unique("scheduled_window").on(t.scheduleId, t.dueAt),
    check(
      "occurrence_state",
      sql`${t.status} in ('started','late','missed','blocked') and (${t.status} in ('started','late'))=(${t.checkId} is not null)`,
    ),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.scheduleId],
      foreignColumns: [
        schedules.workspaceId,
        schedules.projectId,
        schedules.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.checkId],
      foreignColumns: [checks.workspaceId, checks.projectId, checks.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const checkGroups = pgTable(
  "check_groups",
  {
    ...scope(),
    workId: uuid("work_id").primaryKey(),
    comparisonId: uuid("comparison_id").notNull(),
    summary: jsonb("summary").$type<RunProgress>(),
  },
  (t) => [
    index("run_groups").on(t.comparisonId),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.workId],
      foreignColumns: [
        providerWork.workspaceId,
        providerWork.projectId,
        providerWork.id,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();
