import type {
  Aliases,
  DashboardViewInput,
  LibraryContext,
  LibraryFilters,
  QuestionInput,
  QuestionKind,
  QuestionStatus,
  RivalInput,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  uuid,
  primaryKey,
  unique,
  foreignKey,
  integer,
  jsonb,
  timestamp,
  check,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { siteProfiles, products } from "./site-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const id = () => uuid("id").notNull().defaultRandom();
const stamp = () => ({
  actorId: text("actor_id").notNull(),
  actorName: text("actor_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`clock_timestamp()`),
});
const kind = () => text("kind").$type<QuestionKind>().notNull();
const status = () => text("status").$type<QuestionStatus>().notNull();

export const productAliases = pgTable(
  "product_aliases",
  {
    ...scope(),
    productId: uuid("product_id").notNull(),
    data: jsonb("data").$type<Aliases>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.productId] }),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.productId],
      foreignColumns: [products.workspaceId, products.projectId, products.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

function catalog<T>(
  table: "buyers" | "topics" | "competitors" | "saved_views",
) {
  return pgTable(
    table,
    {
      ...scope(),
      id: id(),
      name: text("name").notNull(),
      data: jsonb("data").$type<T>().notNull(),
    },
    (t) => [
      primaryKey({ columns: [t.workspaceId, t.projectId, t.id] }),
      uniqueIndex(table + "_name").on(
        t.workspaceId,
        t.projectId,
        sql`lower(${t.name})`,
      ),
      foreignKey({
        columns: [t.workspaceId, t.projectId],
        foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
      }).onDelete("cascade"),
    ],
  ).enableRLS();
}

export const buyers = catalog<{ evidence: string }>("buyers");
export const topics = catalog<{ evidence: string }>("topics");
export const competitors = catalog<Omit<RivalInput, "name">>("competitors");
export const savedViews = catalog<
  { filters: LibraryFilters } | { report: Omit<DashboardViewInput, "name"> }
>("saved_views");

export const prompts = pgTable(
  "prompts",
  {
    ...scope(),
    id: id(),
    productId: uuid("product_id").notNull(),
    revision: integer("revision").notNull(),
    status: status(),
    fingerprint: text("fingerprint").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.id] }),
    unique("unique_question").on(t.workspaceId, t.projectId, t.fingerprint),
    check(
      "prompt_status",
      sql`${t.status} in ('draft','approved','paused','archived')`,
    ),
    foreignKey({
      name: "prompt_product",
      columns: [t.workspaceId, t.projectId, t.productId],
      foreignColumns: [products.workspaceId, products.projectId, products.id],
    }),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
    }).onDelete("cascade"),
  ],
).enableRLS();

const revisionKey = () => ({
  ...scope(),
  promptId: uuid("prompt_id").notNull(),
  revision: integer("revision").notNull(),
});
export const revisions = pgTable(
  "prompt_revisions",
  {
    ...revisionKey(),
    buyerId: uuid("buyer_id").notNull(),
    topicId: uuid("topic_id").notNull(),
    data: jsonb("data")
      .$type<Omit<QuestionInput, "buyerId" | "topicId">>()
      .notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.projectId, t.promptId, t.revision],
    }),
    check("positive_revision", sql`${t.revision}>0`),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.promptId],
      foreignColumns: [prompts.workspaceId, prompts.projectId, prompts.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "revision_buyer",
      columns: [t.workspaceId, t.projectId, t.buyerId],
      foreignColumns: [buyers.workspaceId, buyers.projectId, buyers.id],
    }),
    foreignKey({
      name: "revision_topic",
      columns: [t.workspaceId, t.projectId, t.topicId],
      foreignColumns: [topics.workspaceId, topics.projectId, topics.id],
    }),
  ],
).enableRLS();

export const reviews = pgTable(
  "prompt_reviews",
  {
    ...revisionKey(),
    ...stamp(),
    id: id().primaryKey(),
    status: status(),
    kind: kind(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.promptId, t.revision],
      foreignColumns: [
        revisions.workspaceId,
        revisions.projectId,
        revisions.promptId,
        revisions.revision,
      ],
    }).onDelete("cascade"),
    index("prompt_history").on(
      t.workspaceId,
      t.projectId,
      t.promptId,
      t.createdAt,
    ),
    check(
      "review_status",
      sql`${t.status} in ('draft','approved','paused','archived')`,
    ),
  ],
).enableRLS();

export const promptSets = pgTable(
  "prompt_sets",
  {
    ...scope(),
    ...stamp(),
    id: id(),
    version: integer("version").notNull(),
    context: jsonb("context").$type<LibraryContext>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.id] }),
    unique("set_version").on(t.workspaceId, t.projectId, t.version),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [siteProfiles.workspaceId, siteProfiles.projectId],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const setMembers = pgTable(
  "prompt_set_members",
  {
    ...revisionKey(),
    setId: uuid("set_id").notNull(),
    kind: kind(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.setId, t.promptId] }),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.setId],
      foreignColumns: [
        promptSets.workspaceId,
        promptSets.projectId,
        promptSets.id,
      ],
    }).onDelete("cascade"),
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

export type CatalogTable<T> = ReturnType<typeof catalog<T>>;
