import type { ContentBrief } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { actions } from "./action-schema";

export const contentBriefs = pgTable(
  "content_briefs",
  {
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    id: uuid("id").primaryKey(),
    grantId: uuid("grant_id").notNull(),
    topicId: text("topic_id").notNull(),
    actionId: uuid("action_id").notNull().unique(),
    manuallyOrdered: boolean("manually_ordered").notNull().default(false),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    data: jsonb("data").$type<ContentBrief>().notNull(),
  },
  (t) => [
    unique("content_topic").on(
      t.workspaceId,
      t.projectId,
      t.grantId,
      t.topicId,
    ),
    check(
      "brief_origin",
      sql`${t.position}>0 and ${t.data}->>'id'=${t.id}::text and ${t.data}->>'workspaceId'=${t.workspaceId}::text and ${t.data}->>'projectId'=${t.projectId}::text and ${t.data}#>>'{topic,id}'=${t.topicId} and ${t.data}#>>'{policy,grantId}'=${t.grantId}::text`,
    ),
    foreignKey({
      name: "brief_action",
      columns: [t.workspaceId, t.projectId, t.actionId],
      foreignColumns: [actions.workspaceId, actions.projectId, actions.id],
    }).onDelete("cascade"),
  ],
).enableRLS();
