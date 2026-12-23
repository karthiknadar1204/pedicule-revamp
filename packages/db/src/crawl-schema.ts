import type { CrawlPage, CrawlState } from "@repo/contracts";
import {
  pgTable,
  text,
  uuid,
  primaryKey,
  foreignKey,
  index,
  integer,
  jsonb,
  timestamp,
} from "drizzle-orm/pg-core";
import { siteProfiles } from "./site-schema";
import { tasks } from "./task-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
export const crawls = pgTable(
  "site_crawls",
  {
    ...scope(),
    taskId: uuid("task_id").notNull(),
    checkpoint: jsonb("checkpoint")
      .$type<Omit<CrawlState, "pages">>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.taskId] }),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.projectId, tasks.id],
    }).onDelete("cascade"),
    index("project_crawl_history").on(t.workspaceId, t.projectId, t.createdAt),
  ],
).enableRLS();

export const siteContentVersions = pgTable(
  "site_content_versions",
  {
    ...scope(),
    url: text("url").notNull(),
    version: integer("version").notNull(),
    data: jsonb("data").$type<CrawlPage>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.url, t.version] }),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const crawlPages = pgTable(
  "site_crawl_pages",
  {
    ...scope(),
    taskId: uuid("task_id").notNull(),
    url: text("url").notNull(),
    version: integer("version").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.taskId, t.url] }),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.taskId],
      foreignColumns: [crawls.workspaceId, crawls.projectId, crawls.taskId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.url, t.version],
      foreignColumns: [
        siteContentVersions.workspaceId,
        siteContentVersions.projectId,
        siteContentVersions.url,
        siteContentVersions.version,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();
