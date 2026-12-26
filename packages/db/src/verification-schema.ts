import type { Supplier } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { connections } from "./provider-schema";
import { projects } from "./workspace-schema";

export const providerVerifications = pgTable(
  "provider_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => connections.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    supplier: text("supplier").$type<Supplier>().notNull(),
    model: text("model").notNull(),
    search: boolean("search").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    cachedTokens: integer("cached_tokens").notNull(),
    searches: integer("searches").notNull(),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("verification_project").on(t.workspaceId, t.projectId, t.createdAt),
    check(
      "verification_usage",
      sql`version>0 AND input_tokens>=cached_tokens AND cached_tokens>=0 AND output_tokens>=0 AND searches>=0 AND cost_micros>=0`,
    ),
  ],
).enableRLS();
