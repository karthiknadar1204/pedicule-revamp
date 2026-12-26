import type { ContentSettings } from "./content-schema";
import type { WebsiteSetup } from "./setup-types";
import type { SiteRead } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  uuid,
  primaryKey,
  unique,
  foreignKey,
  index,
  boolean,
  integer,
  jsonb,
  timestamp,
  check,
} from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";
import { tasks } from "./task-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const time = (name: string) => timestamp(name, { withTimezone: true });

export const siteProfiles = pgTable(
  "site_profiles",
  {
    ...scope(),
    hostname: text("hostname").notNull(),
    url: text("url").notNull(),
    company: text("company").notNull().default(""),
    content: jsonb("content").$type<ContentSettings>(),
    contentAt: time("content_at"),
    setup: jsonb("setup").$type<WebsiteSetup>(),
    brandNames: jsonb("brand_names")
      .$type<{ aliases: string[]; exclusions: string[] }>()
      .notNull()
      .default({ aliases: [], exclusions: [] }),
    market: text("market").notNull().default(""),
    language: text("language").notNull().default(""),
    timeZone: text("time_zone").notNull().default(""),
    description: text("description").notNull().default(""),
    exclusions: jsonb("exclusions").$type<string[]>().default([]).notNull(),
    reviewed: boolean("reviewed").notNull().default(false),
    editedAt: time("edited_at"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId] }),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("content_due")
      .on(t.contentAt)
      .where(sql`content_at is not null`),
    index("site_hostname_idx").on(t.workspaceId, t.hostname),
  ],
).enableRLS();

export const projectDomains = pgTable(
  "project_domains",
  {
    ...scope(),
    hostname: text("hostname").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.hostname] }),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const challenges = pgTable(
  "verification_challenges",
  {
    ...scope(),
    id: uuid("id").primaryKey().defaultRandom(),
    hostname: text("hostname").notNull(),
    method: text("method").$type<"dns" | "file">().notNull(),
    value: text("value").notNull().unique(),
    createdAt: time("created_at").defaultNow().notNull(),
    expiresAt: time("expires_at")
      .notNull()
      .default(sql`now()+interval '24 hours'`),
    verifiedAt: time("verified_at"),
    lastError: text("last_error"),
    checkedAt: time("checked_at"),
  },
  (t) => [
    check("proof_method", sql`${t.method} in ('dns','file')`),
    unique("project_host_challenge").on(t.workspaceId, t.projectId, t.hostname),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.hostname],
      foreignColumns: [
        projectDomains.workspaceId,
        projectDomains.projectId,
        projectDomains.hostname,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const products = pgTable(
  "products",
  {
    ...scope(),
    id: uuid("id").defaultRandom().notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.id] }),
    unique("product_name").on(t.workspaceId, t.projectId, t.name),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const siteReads = pgTable(
  "site_reads",
  {
    ...scope(),
    taskId: uuid("task_id").primaryKey(),
    data: jsonb("data").$type<SiteRead>().notNull(),
    readAt: time("read_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.projectId, tasks.id],
    }).onDelete("cascade"),
    index("project_read_idx").on(t.workspaceId, t.projectId, t.readAt),
  ],
).enableRLS();
