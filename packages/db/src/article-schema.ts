import type {
  ArticleDetail,
  EditorialHistory,
  ArticleDraft,
  ArticlePlan,
  ArticleStatus,
  EvidenceRead,
  EvidenceSheet,
  EvidenceUnread,
  ModelAttempt,
  WriterSettings,
  WriterTask,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  foreignKey,
  check,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";
import { contentIdeas, type ContentSettings } from "./content-schema";
import type { ArticleInput } from "./article-runtime";
import type { ArticleBatch } from "./article-batch";

export type ArticleStep = {
  read?: EvidenceRead;
  wake?: string;
  search?: string;
  receipts?: ArticleDetail["receipts"];
  answer?: ModelAttempt;
  batch?: ArticleBatch;
  retry?: number;
};
type Context = {
  native?: import("./native-plan").NativeJob;
  verification?: {
    start: number;
    manual: boolean;
    passes: number;
    patches: number;
    numeric: boolean;
  };
  settings: WriterSettings;
  check: ContentSettings["check"];
  authorization: string;
  previous: "approved" | "scheduled" | "review";
  earliest: string | null;
};
const time = (key: string) => timestamp(key, { withTimezone: true });
export const articleRuns = pgTable(
  "article_runs",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    ideaId: uuid("idea_id")
      .notNull()
      .references(() => contentIdeas.id, { onDelete: "cascade" }),
    requesterId: text("requester_id").notNull(),
    context: jsonb("context").$type<Context>().notNull(),
    input: jsonb("input").$type<ArticleInput>().notNull(),
    memo: jsonb("memo").$type<Record<string, ArticleStep>>().notNull(),
    status: text("status").$type<ArticleStatus>().notNull(),
    stage: text("stage").$type<ArticleDetail["stage"]>().notNull(),
    step: text("step").notNull(),
    reason: text("reason"),
    evidence: jsonb("evidence").$type<EvidenceSheet>(),
    unread: jsonb("unread").$type<EvidenceUnread[]>(),
    plan: jsonb("plan").$type<ArticlePlan>(),
    signature: jsonb("signature").$type<string[]>(),
    editorial: jsonb("editorial").$type<EditorialHistory>(),
    draft: jsonb("draft").$type<ArticleDraft>(),
    task: jsonb("task").$type<WriterTask>(),
    nextAt: time("next_at"),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("article_history").on(t.workspaceId, t.projectId, t.createdAt),
    index("article_due")
      .on(t.nextAt)
      .where(sql`next_at is not null`),
    uniqueIndex("article_active")
      .on(t.workspaceId, t.projectId)
      .where(
        sql`status in ('queued','running','waiting','paused','failed','uncertain')`,
      ),
    check(
      "article_review_state",
      sql`editorial is null or (draft is not null and plan is not null and evidence is not null and (editorial->>'state') in ('checking','blocked','ready','approved','discarded') and jsonb_array_length(editorial->'revisions')>0)`,
    ),
    check(
      "article_state",
      sql`status in ('queued','running','waiting','paused','failed','uncertain','parked','completed','cancelled') and stage in ('research','plan','write','verify') and (status in ('queued','running','waiting'))=(next_at is not null) and (status<>'completed' or draft is not null)`,
    ),
  ],
).enableRLS();
export type ArticleRun = typeof articleRuns.$inferSelect;

export const latestManuscript = sql`not exists(
  select 1 from article_runs newer
  where newer.workspace_id=${articleRuns.workspaceId} and newer.project_id=${articleRuns.projectId}
  and newer.idea_id=${articleRuns.ideaId} and newer.status='completed'
  and (newer.created_at,newer.id)>(${articleRuns.createdAt},${articleRuns.id}))`;
