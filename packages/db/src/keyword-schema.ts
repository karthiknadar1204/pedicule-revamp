import type { ResearchSettings } from "./research-schema";
import type {
  KeywordCountry,
  KeywordInput,
  KeywordReceipt,
  ReportedKeyword,
  KeywordResponse,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  boolean,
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
import { projects } from "./workspace-schema";
import { connections } from "./provider-schema";

const time = (column: string) => timestamp(column, { withTimezone: true });
const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
export type TrackedTerm = {
  id: string;
  keyword: string;
  createdAt: string;
  reported?: ReportedKeyword;
};
export const keywordMarkets = pgTable(
  "keyword_markets",
  {
    ...scope(),
    country: text("country").$type<KeywordCountry>().notNull(),
    language: text("language").notNull(),
    tracked: jsonb("tracked").$type<TrackedTerm[]>().notNull().default([]),
    competitors: jsonb("competitors").$type<string[]>().notNull().default([]),
    research: jsonb("research").$type<ResearchSettings>(),
    researchAt: time("research_at"),
    enabled: boolean("enabled").notNull().default(false),
    ownerId: text("owner_id"),
    connectionId: uuid("connection_id").references(() => connections.id),
    version: integer("version"),
    nextAt: time("next_at"),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.projectId, t.country, t.language],
    }),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("research_schedule")
      .on(t.researchAt)
      .where(sql`research_at is not null`),
    index("keyword_schedule")
      .on(t.nextAt)
      .where(sql`enabled`),
    check(
      "keyword_tracking",
      sql`jsonb_typeof(tracked)='array' AND jsonb_typeof(competitors)='array' AND (NOT enabled OR (owner_id IS NOT NULL AND connection_id IS NOT NULL AND version>0 AND next_at IS NOT NULL))`,
    ),
  ],
).enableRLS();
export const keywordTasks = pgTable(
  "keyword_tasks",
  {
    ...scope(),
    id: uuid("id").primaryKey(),
    requesterId: text("requester_id").notNull(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => connections.id),
    version: integer("version").notNull(),
    fingerprint: text("fingerprint").notNull(),
    input: jsonb("input").$type<KeywordInput>().notNull(),
    source: text("source").$type<KeywordReceipt["source"]>().notNull(),
    status: text("status").$type<KeywordReceipt["status"]>().notNull(),
    reason: text("reason"),
    response: jsonb("response").$type<KeywordResponse>(),
    createdAt: time("created_at").notNull().defaultNow(),
    postedAt: time("posted_at"),
    settledAt: time("settled_at"),
    nextAt: time("next_at"),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("keyword_market_history").on(t.workspaceId, t.projectId, t.createdAt),
    index("keyword_cache").on(t.projectId, t.fingerprint, t.settledAt),
    uniqueIndex("keyword_inflight")
      .on(t.projectId, t.fingerprint)
      .where(sql`status in ('queued','running','pending','uncertain')`),
    uniqueIndex("keyword_receipt").on(t.projectId, sql`(response->>'id')`),
    index("keyword_due")
      .on(t.nextAt)
      .where(sql`next_at IS NOT NULL`),
    check(
      "keyword_state",
      sql`status IN ('queued','running','pending','complete','failed','uncertain','expired','closed') AND version>0 AND (status IN ('queued','running','pending'))=(next_at IS NOT NULL) AND (status <> 'pending' OR (posted_at IS NOT NULL AND response->>'id' IS NOT NULL)) AND (status <> 'complete' OR (response IS NOT NULL AND settled_at IS NOT NULL))`,
    ),
  ],
).enableRLS();
export type KeywordTask = typeof keywordTasks.$inferSelect;
export type KeywordMarket = typeof keywordMarkets.$inferSelect;
