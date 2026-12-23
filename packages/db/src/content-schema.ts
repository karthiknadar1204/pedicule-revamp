import type { ConnectedRepository } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { siteProfiles } from "./site-schema";
import { tasks } from "./task-schema";

export const contentConnections = pgTable(
  "content_connections",
  {
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    repository: jsonb("repository").$type<ConnectedRepository>().notNull(),
    requireApproval: boolean("require_approval").notNull().default(false),
    queueRevokedAt: timestamp("queue_revoked_at", { withTimezone: true }),
    queueDueAt: timestamp("queue_due_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    launchId: uuid("launch_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId] }),
    foreignKey({
      name: "content_connection_site",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
    }).onDelete("cascade"),
    index("content_due")
      .on(t.queueDueAt)
      .where(sql`${t.launchId} is not null and ${t.queueRevokedAt} is null`),
    index("content_installation").on(sql`(${t.repository}->>'installationId')`),
    check(
      "content_repository_status",
      sql`coalesce(${t.repository}#>>'{report,status}', '') in ('ready','blog_required','attention')`,
    ),
  ],
).enableRLS();
