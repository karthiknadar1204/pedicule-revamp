import type {
  WriterSettings,
  ContentItem,
  ContentStatus,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  uuid,
  timestamp,
  integer,
  doublePrecision,
  foreignKey,
  index,
  uniqueIndex,
  check,
  jsonb,
} from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";
import { researchRuns } from "./research-schema";

export type ContentSettings = {
  writer?: WriterSettings;
  site: string;
  owner: string;
  authorization: string;
  enabled: boolean;
  quietDays: number[];
  pause: { rule: string; at: string; reason: string } | null;
  resumedAt: string | null;
  alerts: Record<string, string>;
  earliest: string | null;
  message: string | null;
  check: { id: string; manual: boolean; refused: number } | null;
};
export type Verification = {
  owner: string;
  authorization: string;
  request: string;
  overview?: string;
  difficulty?: string;
};
const at = (key: string) => timestamp(key, { withTimezone: true });
export const contentIdeas = pgTable(
  "content_ideas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    site: text("site").notNull(),
    runId: uuid("run_id").references(() => researchRuns.id),
    keyword: text("keyword").notNull(),
    title: text("title").notNull(),
    source: text("source").$type<ContentItem["source"]>().notNull(),
    status: text("status").$type<ContentStatus>().notNull(),
    reason: text("reason"),
    rationale: text("rationale"),
    volume: integer("volume"),
    difficulty: doublePrecision("difficulty"),
    fit: doublePrecision("fit"),
    intent: text("intent"),
    cluster: text("cluster"),
    rank: integer("rank"),
    position: integer("position"),
    verification: jsonb("verification").$type<Verification>(),
    createdAt: at("created_at").notNull().defaultNow(),
    changedAt: at("changed_at").notNull().defaultNow(),
    startedAt: at("started_at"),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("content_inventory").on(
      t.workspaceId,
      t.projectId,
      t.site,
      t.status,
      t.createdAt,
    ),
    uniqueIndex("content_topic")
      .on(t.workspaceId, t.projectId, t.site, t.keyword)
      .where(sql`status not in ('rejected','failed')`),
    uniqueIndex("content_slot")
      .on(t.workspaceId, t.projectId, t.site)
      .where(sql`status='scheduled'`),
    check(
      "content_source",
      sql`source in ('owner','agent','search','discovery')`,
    ),
    check(
      "content_status",
      sql`status in ('checking','failed','approved','pending','scheduled','parked','rejected','review','published') and (status<>'scheduled' or started_at is not null)`,
    ),
  ],
).enableRLS();
export type Idea = typeof contentIdeas.$inferSelect;
