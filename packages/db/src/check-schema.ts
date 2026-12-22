import type {
  Answer,
  CheckStatus,
  Decision,
  PriceVersion,
  Proposals,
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
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { billableAttempts, holds, quotes } from "./provider-schema";
import { revisions } from "./library-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const date = (name: string) => timestamp(name, { withTimezone: true });

export type FrozenInput = {
  funding: "trial" | "managed" | "customer";
  maximumMicros: number;
  setVersion: number | null;
  language: string;
  attemptId: string;
  purpose: "measurement" | "onboarding";
  question: string;
  instructions: string;
  model: string;
  search: boolean;
  market: string;
  inputTokens: number;
  outputTokens: number;
  entities: { name: string; aliases: string[]; exclusions: string[] }[];
  price: PriceVersion;
};
export const checks = pgTable(
  "checks",
  {
    ...scope(),
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id").notNull(),
    requestKey: uuid("request_key").notNull(),
    quoteId: uuid("quote_id").notNull().unique(),
    holdId: uuid("hold_id").notNull().unique(),
    input: jsonb("input").$type<FrozenInput>().notNull(),
    status: text("status").$type<CheckStatus>().notNull().default("queued"),
    error: text("error"),
    createdAt: date("created_at").notNull().defaultNow(),
    finishedAt: date("finished_at"),
    dueAt: date("due_at").notNull().defaultNow(),
    lease: uuid("lease"),
    costMicros: bigint("cost_micros", { mode: "number" }),
    proposals: jsonb("proposals").$type<Proposals>(),
    decision: jsonb("decision").$type<Decision>(),
  },
  (t) => [
    unique("check_scope").on(t.workspaceId, t.projectId, t.id),
    unique("check_request").on(t.workspaceId, t.projectId, t.requestKey),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.quoteId],
      foreignColumns: [quotes.workspaceId, quotes.projectId, quotes.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.holdId],
      foreignColumns: [holds.workspaceId, holds.projectId, holds.id],
    }).onDelete("cascade"),
    check(
      "check_state",
      sql`${t.status} in ('queued','submitting','waiting','analyzing','completed','failed','unresolved')`,
    ),
    index("check_due")
      .on(t.dueAt)
      .where(sql`finished_at is null`),
  ],
).enableRLS();

const child = () => ({
  ...scope(),
  checkId: uuid("check_id").notNull().unique(),
});
const link = (t: {
  workspaceId: AnyPgColumn;
  projectId: AnyPgColumn;
  checkId: AnyPgColumn;
}) =>
  foreignKey({
    columns: [t.workspaceId, t.projectId, t.checkId],
    foreignColumns: [checks.workspaceId, checks.projectId, checks.id],
  }).onDelete("cascade");

export const observations = pgTable(
  "observations",
  {
    ...child(),
    id: uuid("id").primaryKey().defaultRandom(),
    promptId: uuid("prompt_id").notNull(),
    revision: integer("revision").notNull(),
    target: text("target").notNull(),
    capabilityVersion: integer("capability_version").notNull(),
    market: text("market").notNull(),
    repeat: integer("repeat").notNull(),
  },
  (t) => [
    link(t),
    unique("observation_key").on(
      t.projectId,
      t.checkId,
      t.promptId,
      t.revision,
      t.market,
      t.target,
      t.capabilityVersion,
      t.repeat,
    ),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.promptId, t.revision],
      foreignColumns: [
        revisions.workspaceId,
        revisions.projectId,
        revisions.promptId,
        revisions.revision,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const checkAttempts = pgTable(
  "check_attempts",
  {
    ...child(),
    attemptId: uuid("attempt_id")
      .primaryKey()
      .references(() => billableAttempts.id, { onDelete: "cascade" }),
    account: text("account").notNull(),
    receiptId: text("receipt_id"),
    submittedAt: date("submitted_at"),
    receivedAt: date("received_at"),
    raw: text("raw"),
    recovered: boolean("recovered").notNull().default(false),
  },
  (t) => [link(t), unique("check_receipt").on(t.account, t.receiptId)],
).enableRLS();

export const answers = pgTable(
  "answers",
  {
    ...child(),
    id: uuid("id").primaryKey().defaultRandom(),
    data: jsonb("data").$type<Omit<Answer, "id">>().notNull(),
  },
  (t) => [link(t)],
).enableRLS();
