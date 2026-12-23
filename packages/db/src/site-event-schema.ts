import type { SiteSource } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { projectDomains } from "./site-schema";

const site = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
  hostname: text("hostname").notNull(),
});
const time = (name: string) => timestamp(name, { withTimezone: true });

export const siteCollectors = pgTable(
  "site_collectors",
  {
    ...site(),
    collection: text("collection").$type<SiteSource>(),
    keyDigest: text("key_digest").unique(),
    issuedAt: time("issued_at"),
    lastReceivedAt: time("last_received_at"),
    receivedToday: integer("received_today").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.hostname] }),
    foreignKey({
      name: "collector_domain_fk",
      columns: [t.workspaceId, t.projectId, t.hostname],
      foreignColumns: [
        projectDomains.workspaceId,
        projectDomains.projectId,
        projectDomains.hostname,
      ],
    }).onDelete("cascade"),
    check(
      "collector_key",
      sql`num_nonnulls(${t.collection},${t.keyDigest},${t.issuedAt}) in (0,3)
        and ${t.collection} in ('worker','logs') and ${t.keyDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check("collector_volume", sql`${t.receivedToday} between 0 and 10000`),
  ],
).enableRLS();

export const siteEvents = pgTable(
  "site_events",
  {
    ...site(),
    collection: text("collection").$type<SiteSource>().notNull(),
    eventDigest: text("event_digest").notNull(),
    at: time("occurred_at").notNull(),
    path: text("path"),
    status: integer("status"),
    source: text("source"),
    kind: text("kind"),
    confidence: text("confidence"),
    reason: text("reason"),
    lost: integer("lost"),
  },
  (t) => [
    primaryKey({
      name: "site_event_id",
      columns: [
        t.workspaceId,
        t.projectId,
        t.hostname,
        t.collection,
        t.eventDigest,
      ],
    }),
    foreignKey({
      name: "site_event_collector_fk",
      columns: [t.workspaceId, t.projectId, t.hostname],
      foreignColumns: [
        siteCollectors.workspaceId,
        siteCollectors.projectId,
        siteCollectors.hostname,
      ],
    }).onDelete("cascade"),
    index("site_event_report_idx").on(t.workspaceId, t.projectId, t.at),
    index("site_event_expiry_idx").on(t.at),
    check("site_event_collection", sql`${t.collection} in ('worker','logs')`),
    check(
      "site_event_shape",
      sql`(num_nonnulls(${t.path},${t.status},${t.source},${t.kind},${t.confidence}),
            num_nonnulls(${t.reason},${t.lost})) in ((5,0),(0,2))`,
    ),
    check(
      "site_event_request",
      sql`${t.path} ~ '^/[^?#[:cntrl:]]*$'
      and ${t.status} between 100 and 599 and length(${t.source}) between 1 and 128
      and ${t.kind} in ('crawler','agent','automation','referral')
      and ${t.confidence} in ('verified','claimed','observed')`,
    ),
    check(
      "site_event_gap",
      sql`${t.reason} in ('offline','missing_logs','cache','limit') and ${t.lost}>0`,
    ),
  ],
).enableRLS();
