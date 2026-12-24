import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { tasks } from "./task-schema";
import type { AnalysisContext } from "./intelligence";

export const intelligence = pgTable(
  "content_intelligence",
  {
    id: uuid("id").primaryKey(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    actorId: text("actor_id").notNull(),
    period: text("period").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }).defaultNow(),
    lease: uuid("lease"),
    attempts: integer("attempts").default(0).notNull(),
    error: text("error"),
    connectionId: uuid("connection_id"),
    connectionVersion: integer("connection_version"),
    research: jsonb("research"),
    researchDueAt: timestamp("research_due_at", { withTimezone: true }),
    context: jsonb("context").$type<AnalysisContext>().notNull(),
    profile: jsonb("profile").$type<Record<string, unknown>>(),
    discovery: jsonb("discovery").$type<Record<string, unknown>>(),
  },
  (t) => [
    uniqueIndex("one_analysis")
      .on(t.grantId)
      .where(sql`${t.stoppedAt} is null`),
    index("analysis_project").on(t.workspaceId, t.projectId, t.createdAt),
    index("research_cycle_due")
      .on(t.researchDueAt)
      .where(sql`${t.stoppedAt} is null and ${t.researchDueAt} is not null`),
    index("analysis_due")
      .on(t.dueAt)
      .where(sql`${t.stoppedAt} is null`),
  ],
).enableRLS();
export const intelligenceCalls = pgTable(
  "intelligence_calls",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    analysisId: uuid("analysis_id")
      .notNull()
      .references(() => intelligence.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    fingerprint: text("fingerprint").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    reservedMicros: integer("reserved_micros").notNull(),
    spentMicros: integer("spent_micros").default(0).notNull(),
    status: text("status").default("sending").notNull(),
    receipt: jsonb("receipt").$type<Record<string, unknown>>(),
    result: jsonb("result").$type<{ text: string; urls: string[] }>(),
  },
  (t) => [
    uniqueIndex("one_intelligence_request")
      .on(t.analysisId, t.fingerprint)
      .where(sql`${t.status}<>'rejected'`),
    index("analysis_history").on(t.analysisId, t.createdAt),
    check(
      "analysis_spend",
      sql`${t.status} in ('sending','uncertain','rejected','complete','failed') and ${t.reservedMicros}>=0 and ${t.spentMicros}>=0`,
    ),
  ],
).enableRLS();
