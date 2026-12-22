import type { PageAudit, PageAuditInput } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  uuid,
  timestamp,
  jsonb,
  integer,
  foreignKey,
  index,
  unique,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";
import { tasks } from "./task-schema";
import { reportSnapshots } from "./report-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const time = (name: string) =>
  timestamp(name, { withTimezone: true }).notNull().defaultNow();

export const pages = pgTable(
  "pages",
  {
    ...scope(),
    id: uuid("id").defaultRandom().primaryKey(),
    url: text("url").notNull(),
    firstSeen: time("first_seen"),
    origins: jsonb("origins").$type<string[]>().notNull(),
  },
  (t) => [
    unique("page_id_scope").on(t.workspaceId, t.projectId, t.id),
    unique("page_url_scope").on(t.workspaceId, t.projectId, t.url),
    check(
      "page_url",
      sql`octet_length(${t.url}) <= 2048 and ${t.url} ~ '^https?://'`,
    ),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const pageInspections = pgTable(
  "page_inspections",
  {
    ...scope(),
    taskId: uuid("task_id").primaryKey(),
    pageId: uuid("page_id").notNull(),
    snapshotId: uuid("snapshot_id").notNull(),
    market: text("market").notNull(),
    input: jsonb("input").$type<PageAuditInput>().notNull(),
    createdAt: time("created_at"),
  },
  (t) => [
    unique("inspection_scope").on(t.workspaceId, t.projectId, t.taskId),
    index("inspection_history").on(
      t.workspaceId,
      t.projectId,
      t.pageId,
      t.createdAt,
    ),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.projectId, tasks.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.pageId],
      foreignColumns: [pages.workspaceId, pages.projectId, pages.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.snapshotId],
      foreignColumns: [
        reportSnapshots.workspaceId,
        reportSnapshots.projectId,
        reportSnapshots.id,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const pageVersions = pgTable(
  "page_versions",
  {
    ...scope(),
    id: uuid("id").primaryKey(),
    observedAt: time("observed_at"),
    data: jsonb("data")
      .$type<Omit<PageAudit, "redirects" | "checks">>()
      .notNull(),
  },
  (t) => [
    unique("page_version_scope").on(t.workspaceId, t.projectId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.id],
      foreignColumns: [
        pageInspections.workspaceId,
        pageInspections.projectId,
        pageInspections.taskId,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();

function evidence<T>(table: "redirects" | "audit_findings") {
  return pgTable(
    table,
    {
      ...scope(),
      versionId: uuid("version_id").notNull(),
      position: integer("position").notNull(),
      data: jsonb("data").$type<T>().notNull(),
    },
    (t) => [
      primaryKey({ columns: [t.versionId, t.position] }),
      foreignKey({
        columns: [t.workspaceId, t.projectId, t.versionId],
        foreignColumns: [
          pageVersions.workspaceId,
          pageVersions.projectId,
          pageVersions.id,
        ],
      }).onDelete("cascade"),
    ],
  ).enableRLS();
}
export const redirects = evidence<PageAudit["redirects"][number]>("redirects");
export const auditFindings =
  evidence<PageAudit["checks"][number]>("audit_findings");
export const sourceReviews = pgTable(
  "source_reviews",
  {
    ...scope(),
    id: uuid("id").defaultRandom().primaryKey(),
    versionId: uuid("version_id").notNull(),
    actorId: text("actor_id").notNull(),
    actorName: text("actor_name").notNull(),
    createdAt: time("created_at"),
    decision: text("decision").$type<PageAudit["articleStatus"]>().notNull(),
    evidence: text("evidence").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.versionId],
      foreignColumns: [
        pageVersions.workspaceId,
        pageVersions.projectId,
        pageVersions.id,
      ],
    }).onDelete("cascade"),
    index("source_review_history").on(
      t.workspaceId,
      t.projectId,
      t.versionId,
      t.createdAt,
    ),
    check(
      "review_decision",
      sql`${t.decision} in ('unknown','included','correction','verified_omission','outside_scope') and length(${t.evidence}) between 1 and 500`,
    ),
  ],
).enableRLS();
