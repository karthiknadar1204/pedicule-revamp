import type {
  SiteDigest,
  CrawlPage,
  InventorySnapshot,
  WebsiteInventory,
  WebsiteProfile,
  ModelPin,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  uuid,
  timestamp,
  jsonb,
  integer,
  foreignKey,
  primaryKey,
  boolean,
  check,
  index,
} from "drizzle-orm/pg-core";
import { siteProfiles } from "./site-schema";

export type Reading = {
  digest?: SiteDigest;
  cursor: unknown;
  pages: CrawlPage[];
  home: CrawlPage | null;
  source: InventorySnapshot["source"];
  truncated: boolean;
};
export type SavedInventory = Omit<InventorySnapshot, "pages"> & {
  unavailable?: { url: string; version: number; fingerprint: string }[];
  pages: (CrawlPage & {
    version: number;
    change: "new" | "changed" | "unchanged";
  })[];
  home: CrawlPage | null;
};
export type ProfileJob = {
  id: string;
  pin: ModelPin;
  priceId: string;
  snapshotId: string;
  submittedAt: string;
  responseId: string | null;
};
const time = (key: string) => timestamp(key, { withTimezone: true });
export const inventories = pgTable(
  "site_inventories",
  {
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    id: uuid("id").notNull().defaultRandom(),
    url: text("url").notNull(),
    exclusions: jsonb("exclusions").$type<string[]>().notNull(),
    status: text("status")
      .$type<WebsiteInventory["status"]>()
      .notNull()
      .default("idle"),
    startedAt: time("started_at"),
    finishedAt: time("finished_at"),
    nextAt: time("next_at").defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    delivery: uuid("delivery"),
    checkpoint: integer("checkpoint").notNull().default(0),
    reading: jsonb("reading").$type<Reading>(),
    error: text("error"),
    notes: jsonb("notes").$type<string[]>().notNull().default([]),
    skipped: jsonb("skipped")
      .$type<WebsiteInventory["skipped"]>()
      .notNull()
      .default([]),
    snapshot: jsonb("snapshot").$type<SavedInventory>(),
    screenshot: text("screenshot"),
    profile: jsonb("profile").$type<WebsiteProfile>(),
    profileLocked: boolean("profile_locked").notNull().default(false),
    profileStatus: text("profile_status")
      .$type<WebsiteInventory["profileStatus"]>()
      .notNull()
      .default("idle"),
    profileError: text("profile_error"),
    profileJob: jsonb("profile_job").$type<ProfileJob>(),
    profileAttempts: integer("profile_attempts").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId] }),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
    }).onDelete("cascade"),
    index("site_inventory_due").on(t.nextAt),
    check(
      "inventory_state",
      sql`status in ('idle','queued','running','completed','failed','cancelled') and attempts>=0 and checkpoint>=0 and profile_attempts>=0
 and profile_status in ('idle','queued','running','failed','completed','unavailable','uncertain')
 and (not profile_locked or profile is not null)
 and (status <> 'completed' or snapshot is not null)
 and (profile_status <> 'uncertain' or profile_job is not null)`,
    ),
  ],
).enableRLS();
export type Inventory = typeof inventories.$inferSelect;
