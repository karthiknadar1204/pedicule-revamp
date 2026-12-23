import type { ResearchPage, ResearchSheet } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { contentBriefs } from "./brief-schema";
import { tasks } from "./task-schema";

export const briefResearch = pgTable(
  "brief_research",
  {
    briefId: uuid("brief_id")
      .primaryKey()
      .references(() => contentBriefs.id, { onDelete: "cascade" }),
    lease: uuid("lease"),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    sheet: jsonb("sheet").$type<ResearchSheet>(),
  },
  (t) => [
    check(
      "research_progress",
      sql`${t.lease} is not null or ${t.sheet} is not null`,
    ),
  ],
).enableRLS();

export const researchPages = pgTable(
  "research_pages",
  {
    grantId: uuid("grant_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    page: jsonb("page").$type<ResearchPage>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.grantId, t.url] }),
    check(
      "research_source",
      sql`octet_length(${t.url})<=2048 and ${t.page}->>'url'=${t.url}`,
    ),
  ],
).enableRLS();
