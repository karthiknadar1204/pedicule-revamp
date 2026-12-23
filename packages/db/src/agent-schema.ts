import type { CheckInput } from "@repo/contracts";
import {
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth-schema";
import { projects } from "./workspace-schema";

const created = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const expiry = () => timestamp("expires_at", { withTimezone: true }).notNull();
const id = () => uuid("id").primaryKey().defaultRandom();

export const agentClients = pgTable("agent_clients", {
  id: id(),
  name: text("name").notNull(),
  redirects: text("redirects").array().notNull(),
  createdAt: created(),
});

const client = () =>
  uuid("client_id")
    .notNull()
    .references(() => agentClients.id, { onDelete: "cascade" });

export const agentRequests = pgTable("agent_requests", {
  id: id(),
  clientId: client(),
  resource: text("resource").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  challenge: text("challenge").notNull(),
  state: text("state").notNull(),
  scopes: text("scopes").array().notNull(),
  expiresAt: expiry(),
});

export const agentGrants = pgTable(
  "agent_grants",
  {
    id: id(),
    clientId: client(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    scopes: text("scopes").array().notNull(),
    code: text("code_digest").unique(),
    challenge: text("challenge").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    access: text("access_digest").unique(),
    refresh: text("refresh_digest").unique(),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
    expiresAt: expiry(),
    createdAt: created(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("agent_project").on(t.workspaceId, t.projectId, t.createdAt),
  ],
);

const grant = () =>
  uuid("grant_id")
    .notNull()
    .references(() => agentGrants.id, { onDelete: "cascade" });

export const agentActivity = pgTable(
  "agent_activity",
  {
    id: id(),
    grantId: grant(),
    operation: text("operation").notNull(),
    status: integer("status").notNull(),
    createdAt: created(),
  },
  (t) => [index("agent_events").on(t.grantId, t.createdAt)],
);

export const agentApprovals = pgTable(
  "agent_approvals",
  {
    id: id(),
    grantId: grant(),
    quoteId: uuid("quote_id").notNull(),
    input: jsonb("input").$type<CheckInput>().notNull(),
    decision: text("decision").$type<"allow" | "deny">(),
    expiresAt: expiry(),
  },
  (t) => [unique("agent_quote").on(t.grantId, t.quoteId)],
);
