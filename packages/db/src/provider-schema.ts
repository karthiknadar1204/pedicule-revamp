import type {
  Funding,
  PriceVersion,
  ProviderConnection,
  SpendHold,
  SpendQuote,
  Supplier,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { projects, workspaces } from "./workspace-schema";
import { promptSets } from "./library-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const projectKey = (t: { workspaceId: AnyPgColumn; projectId: AnyPgColumn }) =>
  foreignKey({
    columns: [t.workspaceId, t.projectId],
    foreignColumns: [projects.workspaceId, projects.id],
  }).onDelete("cascade");
const id = () => uuid("id").primaryKey().defaultRandom();
const time = (name: string) =>
  timestamp(name, { withTimezone: true }).notNull();
const created = () => time("created_at").defaultNow();
const money = (name: string) => bigint(name, { mode: "number" }).notNull();
const funding = () => text("funding").$type<Funding>().notNull();
const limits = () => ({
  funding: funding(),
  limitMicros: money("limit_micros"),
  limitUnits: integer("limit_units").notNull(),
});
const validLimits = (name: string) =>
  check(
    name,
    sql`funding in ('trial','managed','customer') and limit_micros between 0 and 10000000000 and limit_units between 0 and 100000`,
  );

export const priceVersions = pgTable("price_versions", {
  id: text("id").primaryKey(),
  targetId: text("target_id").notNull(),
  rates: jsonb("rates").$type<Omit<PriceVersion, "id">>().notNull(),
  createdAt: created(),
}).enableRLS();

export const marketRules = pgTable(
  "target_markets",
  {
    ...scope(),
    targetId: text("target_id").notNull(),
    market: text("market").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.targetId, t.market] }),
    projectKey(t),
  ],
).enableRLS();

export const connections = pgTable(
  "provider_connections",
  {
    ...scope(),
    id: id(),
    ownerId: text("owner_id").notNull(),
    supplier: text("supplier").$type<Supplier>().notNull(),
    masked: text("masked").notNull(),
    version: integer("version").notNull(),
    sealed: text("sealed"),
    status: text("status").$type<ProviderConnection["status"]>().notNull(),
    verifiedModels: jsonb("verified_models").$type<string[]>().notNull(),
    updatedAt: time("updated_at").defaultNow(),
  },
  (t) => [
    projectKey(t),
    index("provider_project").on(t.workspaceId, t.projectId),
    check(
      "credential_status",
      sql`status in ('unverified','verified','revoked') and (status='revoked')=(sealed is null) and version>0`,
    ),
  ],
).enableRLS();

export const entitlements = pgTable(
  "funding_entitlements",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    ...limits(),
    enabled: boolean("enabled").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.funding] }),
    validLimits("entitlement_bounds"),
  ],
).enableRLS();

export const budgets = pgTable(
  "spend_budgets",
  {
    ...scope(),
    ...limits(),
    period: text("period").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.period, t.funding] }),
    projectKey(t),
    validLimits("budget_bounds"),
  ],
).enableRLS();

export const quotes = pgTable(
  "spend_quotes",
  {
    ...scope(),
    id: id(),
    setId: uuid("set_id"),
    creatorId: text("creator_id").notNull(),
    data: jsonb("data")
      .$type<Omit<SpendQuote, "id" | "expiresAt"> & { assessmentId?: string }>()
      .notNull(),
    createdAt: created(),
    expiresAt: time("expires_at"),
  },
  (t) => [
    projectKey(t),
    unique("quote_scope").on(t.workspaceId, t.projectId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.setId],
      foreignColumns: [
        promptSets.workspaceId,
        promptSets.projectId,
        promptSets.id,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const holds = pgTable(
  "spend_holds",
  {
    ...scope(),
    id: id(),
    quoteId: uuid("quote_id").notNull().unique(),
    ownerId: text("owner_id").notNull(),
    requestKey: uuid("request_key").notNull(),
    fingerprint: text("fingerprint").notNull(),
    period: text("period").notNull(),
    funding: funding(),
    status: text("status").$type<SpendHold["status"]>().notNull(),
    amountMicros: money("amount_micros"),
    units: integer("units").notNull(),
    createdAt: created(),
    expiresAt: time("expires_at"),
  },
  (t) => [
    unique("request_scope").on(t.workspaceId, t.projectId, t.requestKey),
    unique("hold_scope").on(t.workspaceId, t.projectId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.quoteId],
      foreignColumns: [quotes.workspaceId, quotes.projectId, quotes.id],
    }).onDelete("cascade"),
    check(
      "spend_hold_state",
      sql`status in ('reserved','running','released','settled') and amount_micros>=0 and units>0`,
    ),
    index("period_charges").on(t.workspaceId, t.period, t.funding),
  ],
).enableRLS();

const batch = () => ({ ...scope(), holdId: uuid("hold_id").notNull() });
const holdKey = (t: {
  workspaceId: AnyPgColumn;
  projectId: AnyPgColumn;
  holdId: AnyPgColumn;
}) =>
  foreignKey({
    columns: [t.workspaceId, t.projectId, t.holdId],
    foreignColumns: [holds.workspaceId, holds.projectId, holds.id],
  }).onDelete("cascade");

export const providerWork = pgTable(
  "provider_work",
  {
    ...batch(),
    id: id(),
    targetId: text("target_id").notNull(),
    market: text("market").notNull(),
    quantity: integer("quantity").notNull(),
    attemptMicros: money("attempt_micros"),
  },
  (t) => [
    holdKey(t),
    unique("one_market_batch").on(t.holdId, t.targetId, t.market),
    unique("work_scope").on(t.workspaceId, t.projectId, t.id),
  ],
).enableRLS();

export const providerOutbox = pgTable(
  "provider_outbox",
  {
    ...scope(),
    workId: uuid("work_id").primaryKey(),
    createdAt: created(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.workId],
      foreignColumns: [
        providerWork.workspaceId,
        providerWork.projectId,
        providerWork.id,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const billableAttempts = pgTable(
  "billable_attempts",
  {
    ...batch(),
    id: id(),
    workId: uuid("work_id").notNull(),
    slot: integer("slot").notNull(),
    attempt: integer("attempt").notNull(),
    createdAt: created(),
  },
  (t) => [
    unique("work_slot_attempt").on(t.workId, t.slot, t.attempt),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.workId],
      foreignColumns: [
        providerWork.workspaceId,
        providerWork.projectId,
        providerWork.id,
      ],
    }).onDelete("cascade"),
    holdKey(t),
  ],
).enableRLS();

export const usageEvents = pgTable(
  "usage_events",
  {
    ...batch(),
    id: id(),
    attemptId: uuid("attempt_id")
      .references(() => billableAttempts.id, { onDelete: "cascade" })
      .unique(),
    supplier: text("supplier").$type<Supplier>().notNull(),
    account: text("account").notNull(),
    receipt: text("receipt").notNull(),
    amountMicros: money("amount_micros"),
    units: integer("units").notNull(),
    currency: text("currency").notNull().default("USD"),
    adjustmentFor: uuid("adjustment_for"),
    createdAt: created(),
  },
  (t) => [
    holdKey(t),
    unique("supplier_charge").on(t.supplier, t.account, t.receipt),
    index("hold_usage").on(t.holdId),
    check(
      "event_amount",
      sql`currency='USD' and units in (0,1) and ((attempt_id is not null and adjustment_for is null and amount_micros >= 0) or (attempt_id is null and adjustment_for is not null and units=0))`,
    ),
  ],
).enableRLS();
