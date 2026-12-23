import { foreignKey, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";

export const slackInstallations = pgTable(
  "slack_installations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    teamId: text("team_id").notNull(),
    teamName: text("team_name").notNull(),
    sealed: text("sealed").notNull(),
  },
  (t) => [
    unique("slack_project").on(t.workspaceId, t.projectId),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
  ],
).enableRLS();
