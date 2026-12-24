import type {
  KeywordCountry,
  KeywordOperation,
  KeywordResearch,
  KeywordResponse,
  RankDepth,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { intelligence } from "./intelligence-schema";
import { projects } from "./workspace-schema";

export type KeywordStep = {
  operation: KeywordOperation;
  researchStage?: "overview" | "difficulty" | "suggestions" | "wider" | "rank";
  language?: string;
  seedGroups?: Record<string, string>;
  depth?: RankDepth;
  verifyDrop?: string[];
  keywords: string[];
  estimate: number;
  receipts: KeywordResponse[];
};
type RunStatus = NonNullable<KeywordResearch["run"]>["status"];

export const keywordRuns = pgTable(
  "keyword_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    analysisId: uuid("analysis_id").references(() => intelligence.id, {
      onDelete: "cascade",
    }),
    actorId: text("actor_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    version: integer("version").notNull(),
    domain: text("domain").notNull(),
    country: text("country").$type<KeywordCountry>().notNull(),
    settings: text("settings").notNull(),
    period: text("period").notNull(),
    steps: jsonb("steps").$type<KeywordStep[]>().notNull(),
    status: text("status").$type<RunStatus>().notNull().default("queued"),
    reservedMicros: integer("reserved_micros").notNull(),
    reservedUnits: integer("reserved_units").notNull(),
    spentMicros: integer("spent_micros").notNull().default(0),
    spentUnits: integer("spent_units").notNull().default(0),
    lease: uuid("lease"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    nextAt: timestamp("next_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    check(
      "research_status",
      sql`status in ('queued','running','complete','partial','uncertain')`,
    ),
    check(
      "research_budget",
      sql`least(reserved_micros,reserved_units,spent_micros,spent_units)>=0`,
    ),
    index("keyword_history").on(
      t.workspaceId,
      t.projectId,
      t.country,
      t.createdAt,
    ),
    uniqueIndex("active_research")
      .on(t.workspaceId, t.projectId, t.country)
      .where(sql`status in ('queued','running','uncertain')`),
    index("research_due")
      .on(t.nextAt)
      .where(sql`status in ('queued','running')`),
  ],
).enableRLS();

export type KeywordRun = typeof keywordRuns.$inferSelect;
