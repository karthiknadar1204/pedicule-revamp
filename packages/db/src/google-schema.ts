import type {
  GoogleFailure,
  GoogleLink,
  GoogleProperty,
  GoogleReportKind,
  GoogleService,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { projects, workspaces } from "./workspace-schema";
import { user } from "./auth-schema";

const time = (name: string) => timestamp(name, { withTimezone: true });
const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});

export const googleGrants = pgTable(
  "google_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    email: text("email").notNull(),
    services: jsonb("services").$type<GoogleService[]>().notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    sealed: text("sealed"),
    expiresAt: time("expires_at").notNull(),
    reconnect: boolean("reconnect").notNull().default(false),
    revokingAt: time("revoking_at"),
    revision: integer("revision").notNull().default(1),
  },
  (t) => [
    unique("google_grant_scope").on(t.workspaceId, t.id),
    unique("google_grant_subject").on(t.workspaceId, t.ownerId, t.subject),
    index("google_subject_grants").on(t.subject),
    check(
      "google_grant_metadata",
      sql`jsonb_typeof(services) = 'array' and jsonb_typeof(scopes) = 'array' and revision > 0`,
    ),
  ],
).enableRLS();

export const propertyLinks = pgTable(
  "property_links",
  {
    ...scope(),
    id: uuid("id").primaryKey().defaultRandom(),
    grantId: uuid("grant_id").notNull(),
    service: text("service").$type<GoogleService>().notNull(),
    property: jsonb("property").$type<GoogleProperty>().notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
    unlinkedAt: time("unlinked_at"),
    syncedAt: time("synced_at"),
    from: date("date_from"),
    to: date("date_to"),
    pairsFrom: date("pairs_from"),
    pairsTo: date("pairs_to"),
    pairsLimitedThrough: date("pairs_limited_through"),
    limited: boolean("limited").notNull().default(false),
  },
  (t) => [
    foreignKey({
      name: "google_link_project",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "google_link_grant",
      columns: [t.workspaceId, t.grantId],
      foreignColumns: [googleGrants.workspaceId, googleGrants.id],
    }).onDelete("cascade"),
    unique("google_link_scope").on(t.workspaceId, t.projectId, t.id),
    uniqueIndex("google_active_property")
      .on(t.workspaceId, t.projectId, t.service)
      .where(sql`unlinked_at is null`),
    index("google_grant_links").on(t.grantId),
    check(
      "google_link_property",
      sql`service in ('search','analytics') and service is not distinct from property->>'service' and coalesce(property->>'id','') <> '' and coalesce(property->>'timeZone','') <> ''`,
    ),
    check(
      "google_pair_range",
      sql`(pairs_from is null)=(pairs_to is null) and pairs_from<=pairs_to and (service='search' or pairs_from is null) and (pairs_limited_through is null or (pairs_from is not null and pairs_limited_through between pairs_from and pairs_to))`,
    ),
    check(
      "google_link_range",
      sql`(date_from is null)=(date_to is null) and date_from<=date_to`,
    ),
  ],
).enableRLS();

const linkFields = () => ({ ...scope(), linkId: uuid("link_id").notNull() });
const linkKey = (
  name: string,
  t: { workspaceId: AnyPgColumn; projectId: AnyPgColumn; linkId: AnyPgColumn },
) =>
  foreignKey({
    name,
    columns: [t.workspaceId, t.projectId, t.linkId],
    foreignColumns: [
      propertyLinks.workspaceId,
      propertyLinks.projectId,
      propertyLinks.id,
    ],
  }).onDelete("cascade");

export const syncCursors = pgTable(
  "sync_cursors",
  {
    ...linkFields(),
    status: text("status")
      .$type<GoogleLink["status"]>()
      .notNull()
      .default("queued"),
    error: text("error").$type<GoogleFailure>(),
    nextAt: time("next_at").notNull().defaultNow(),
    lease: uuid("lease"),
    attempts: integer("attempts").notNull().default(0),
    from: date("date_from"),
    to: date("date_to"),
    report: text("report").$type<GoogleReportKind>(),
    offset: integer("next_offset").notNull().default(0),
    pairsLimited: boolean("pairs_limited").notNull().default(false),
    limited: boolean("limited").notNull().default(false),
  },
  (t) => [
    linkKey("google_cursor_scope", t),
    primaryKey({ columns: [t.linkId] }),
    index("google_cursor_due").on(t.nextAt),
    check(
      "google_cursor_status",
      sql`status in ('queued','syncing','ready','failed') and (status='syncing')=(lease is not null) and (status='failed')=(error is not null) and next_offset>=0`,
    ),
    check(
      "google_cursor_window",
      sql`(report is null)=(date_from is null) and (date_from is null)=(date_to is null) and date_from<=date_to`,
    ),
  ],
).enableRLS();

const daily = () => ({
  ...linkFields(),
  date: date("date").notNull(),
  report: text("report").$type<GoogleReportKind>().notNull(),
  key: text("key").notNull(),
  source: text("source").notNull(),
  dimension: text("dimension").notNull(),
  published: boolean("published").notNull().default(false),
});
const count = (name: string) => bigint(name, { mode: "number" }).notNull();
const dailyKey = (t: {
  linkId: AnyPgColumn;
  report: AnyPgColumn;
  date: AnyPgColumn;
  published: AnyPgColumn;
  dimension: AnyPgColumn;
}) =>
  primaryKey({
    columns: [t.linkId, t.published, t.date, t.report, t.dimension],
  });

export const searchDaily = pgTable(
  "search_daily",
  {
    ...daily(),
    clicks: count("clicks"),
    impressions: count("impressions"),
    position: doublePrecision("position"),
    country: text("country").notNull().default(""),
    device: text("device").notNull().default(""),
  },
  (t) => [
    linkKey("google_search_scope", t),
    dailyKey(t),
    check(
      "google_search_report",
      sql`clicks>=0 and impressions>=0 and (report='totals')=(key='') and (
        (report in ('totals','pages','queries') and source='' and country='' and device='') or
        (report='pairs' and source<>'' and country ~ '^[a-z]{3}$' and device ~ '^[A-Z]+$')
      )`,
    ),
  ],
).enableRLS();

export const searchInspections = pgTable(
  "search_inspections",
  {
    ...linkFields(),
    page: text("page").notNull(),
    verdict: text("verdict"),
    coverage: text("coverage"),
    indexedAt: time("indexed_at"),
    lastCrawledAt: time("last_crawled_at"),
    checkedAt: time("checked_at").notNull(),
    error: text("error"),
  },
  (t) => [
    linkKey("google_inspection_scope", t),
    primaryKey({ columns: [t.linkId, t.page] }),
  ],
).enableRLS();

export const analyticsDaily = pgTable(
  "analytics_daily",
  {
    ...daily(),
    sessions: count("sessions"),
    keyEvents: doublePrecision("key_events").notNull(),
    signups: doublePrecision("signups").notNull(),
    purchases: doublePrecision("purchases").notNull(),
  },
  (t) => [
    linkKey("google_analytics_scope", t),
    dailyKey(t),
    check(
      "google_analytics_report",
      sql`report in ('sessions','events') and sessions>=0 and key_events>=0 and signups>=0 and purchases>=0`,
    ),
  ],
).enableRLS();
