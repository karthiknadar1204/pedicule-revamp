import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  check,
  index,
  unique,
} from "drizzle-orm/pg-core";
import { tasks } from "./task-schema";
import { articleRevisions } from "./writing-schema";
import { user } from "./auth-schema";

export const publicationSettings = pgTable(
  "publication_settings",
  {
    launchId: uuid("launch_id")
      .primaryKey()
      .references(() => tasks.id, { onDelete: "cascade" }),
    actor: text("actor")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sha: text("sha").notNull(),
    mode: text("mode").notNull(),
  },
  () => [
    check("publication_mode", sql`mode in ('off','preview','pull_request')`),
  ],
).enableRLS();

export const pageBuilds = pgTable(
  "page_builds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    launchId: uuid("launch_id")
      .notNull()
      .references(() => publicationSettings.launchId, { onDelete: "cascade" }),
    revisionId: uuid("revision_id")
      .notNull()
      .references(() => articleRevisions.id, { onDelete: "cascade" }),
    sha: text("sha").notNull(),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("queued"),
    lease: uuid("lease"),
    due: timestamp("due", { withTimezone: true }).notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    report: jsonb("report").notNull().default({}),
    progress: text("progress"),
    modelRoutes:
      jsonb("model_routes").$type<import("@repo/contracts").ModelPins>(),
    progressVersion: integer("progress_version").notNull().default(0),
    artifact: text("artifact"),
    desktop: text("desktop"),
    mobile: text("mobile"),
  },
  (t) => [
    unique("page_build_revision").on(t.launchId, t.revisionId, t.sha),
    index("page_build_due")
      .on(t.due)
      .where(sql`status in ('queued','building','publishing')`),
    check(
      "page_build_state",
      sql`status in ('queued','building','preview','publishing','opened','failed') and kind in ('preview','pull_request')`,
    ),
  ],
).enableRLS();
