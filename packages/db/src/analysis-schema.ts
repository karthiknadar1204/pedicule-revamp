import type {
  AnswerSource,
  Judgment,
  Mention,
  MentionEntity,
  MentionReview,
  SourceEvidence,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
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
import { answers, checks } from "./check-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
  answerId: uuid("answer_id").notNull(),
  revision: integer("revision").notNull(),
});

export const analysisVersions = pgTable(
  "analysis_versions",
  {
    ...scope(),
    id: uuid("id").primaryKey().defaultRandom(),
    requestKey: uuid("request_key").notNull().defaultRandom(),
    actorId: text("actor_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    rule: text("rule").notNull().default("mentions-v1"),
    entities: jsonb("entities").$type<MentionEntity[]>().notNull(),
    reviews: jsonb("reviews").$type<MentionReview[]>().notNull().default([]),
    status: text("status")
      .$type<"queued" | "ready" | "failed">()
      .notNull()
      .default("queued"),
    queryState: text("query_state").$type<SourceEvidence["queryState"]>(),
    assessmentId: uuid("assessment_id").unique(),
    assessmentKey: uuid("assessment_key"),
    deniedKeys: uuid("denied_keys").array().notNull().default([]),
    denial: text("denial"),
  },
  (t) => [
    unique("analysis_revision").on(t.answerId, t.revision),
    unique("analysis_scope").on(
      t.workspaceId,
      t.projectId,
      t.answerId,
      t.revision,
    ),
    unique("analysis_request").on(t.answerId, t.requestKey),
    index("analysis_pending")
      .on(t.createdAt)
      .where(sql`status='queued'`),
    check(
      "analysis_state",
      sql`${t.revision}>0 and ${t.status} in ('queued','ready','failed')`,
    ),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.answerId],
      foreignColumns: [answers.workspaceId, answers.projectId, answers.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.assessmentId],
      foreignColumns: [checks.workspaceId, checks.projectId, checks.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

function evidence<T>(
  table: "answer_queries" | "answer_sources" | "entity_mentions" | "judgments",
) {
  return pgTable(
    table,
    {
      ...scope(),
      position: integer("position").notNull(),
      data: jsonb("data").$type<T>().notNull(),
    },
    (t) => [
      primaryKey({ columns: [t.answerId, t.revision, t.position] }),
      foreignKey({
        columns: [t.workspaceId, t.projectId, t.answerId, t.revision],
        foreignColumns: [
          analysisVersions.workspaceId,
          analysisVersions.projectId,
          analysisVersions.answerId,
          analysisVersions.revision,
        ],
      }).onDelete("cascade"),
    ],
  ).enableRLS();
}
export const answerQueries = evidence<string>("answer_queries");
export const answerSources = evidence<AnswerSource>("answer_sources");
export const entityMentions = evidence<Mention>("entity_mentions");
export const judgments = evidence<Judgment>("judgments");
