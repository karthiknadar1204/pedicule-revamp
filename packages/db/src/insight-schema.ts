import type {
  DetectedProposal,
  DetectionResult,
  Finding,
  InsightEvidence,
  Proposal,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  bigint,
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
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const time = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid("id").defaultRandom().primaryKey();

export const detectionPasses = pgTable(
  "detection_passes",
  {
    ...scope(),
    id: id(),
    dueAt: time("due_at").notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    workerXid: bigint("worker_xid", { mode: "bigint" }),
    analyzedAt: time("analyzed_at"),
    summary: jsonb("summary").$type<Omit<DetectionResult, "proposals">>(),
  },
  (t) => [
    unique("detection_scope").on(t.workspaceId, t.projectId, t.id),
    uniqueIndex("detection_pending")
      .on(t.workspaceId, t.projectId)
      .where(sql`analyzed_at is null`),
    index("detection_due")
      .on(t.dueAt)
      .where(sql`analyzed_at is null and attempts < 3`),
    index("detection_latest").on(t.workspaceId, t.projectId, t.analyzedAt),
    check(
      "detection_result",
      sql`(${t.analyzedAt} is null)=(${t.summary} is null) and ${t.attempts} between 0 and 3`,
    ),
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const proposals = pgTable(
  "proposals",
  {
    ...scope(),
    id: id(),
    key: text("key").notNull(),
    passId: uuid("pass_id").notNull(),
    evidencePassId: uuid("evidence_pass_id").notNull(),
    digest: text("digest").notNull(),
    position: integer("position").notNull(),
    revision: integer("revision").notNull().default(1),
    status: text("status")
      .$type<Proposal["status"]>()
      .notNull()
      .default("open"),
    duplicateOf: uuid("duplicate_of"),
    data: jsonb("data")
      .$type<Omit<DetectedProposal, "key" | "findings">>()
      .notNull(),
  },
  (t) => [
    unique("proposal_scope").on(t.workspaceId, t.projectId, t.id),
    unique("proposal_key").on(t.workspaceId, t.projectId, t.key),
    check(
      "proposal_status",
      sql`${t.revision}>0 and ${t.status} in ('open','dismissed','duplicate','reopened','accepted') and (${t.status}='duplicate')=(${t.duplicateOf} is not null) and ${t.duplicateOf}<>${t.id}`,
    ),
    foreignKey({
      name: "proposal_duplicate",
      columns: [t.workspaceId, t.projectId, t.duplicateOf],
      foreignColumns: [t.workspaceId, t.projectId, t.id],
    }),
    ...[t.passId, t.evidencePassId].map((column) =>
      foreignKey({
        columns: [t.workspaceId, t.projectId, column],
        foreignColumns: [
          detectionPasses.workspaceId,
          detectionPasses.projectId,
          detectionPasses.id,
        ],
      }).onDelete("cascade"),
    ),
  ],
).enableRLS();

export const findings = pgTable(
  "findings",
  {
    ...scope(),
    id: id(),
    proposalId: uuid("proposal_id").notNull(),
    passId: uuid("pass_id").notNull(),
    position: integer("position").notNull(),
    data: jsonb("data").$type<Omit<Finding, "evidence">>().notNull(),
  },
  (t) => [
    unique("finding_scope").on(t.workspaceId, t.projectId, t.id),
    unique("finding_position").on(t.proposalId, t.passId, t.position),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.proposalId],
      foreignColumns: [
        proposals.workspaceId,
        proposals.projectId,
        proposals.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.passId],
      foreignColumns: [
        detectionPasses.workspaceId,
        detectionPasses.projectId,
        detectionPasses.id,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const findingEvidence = pgTable(
  "finding_evidence",
  {
    ...scope(),
    findingId: uuid("finding_id").notNull(),
    position: integer("position").notNull(),
    data: jsonb("data").$type<InsightEvidence>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.findingId, t.position] }),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.findingId],
      foreignColumns: [findings.workspaceId, findings.projectId, findings.id],
    }).onDelete("cascade"),
  ],
).enableRLS();
