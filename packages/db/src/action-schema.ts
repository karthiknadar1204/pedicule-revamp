import type { OutcomeReading, TrackedAction } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { proposals } from "./insight-schema";
import type { OutcomeBaseline } from "./outcome-metrics";

const scopedId = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
  id: uuid("id").defaultRandom().primaryKey(),
});
const time = (name: string) => timestamp(name, { withTimezone: true });
type Plan = Pick<
  TrackedAction,
  | "proposal"
  | "timeZone"
  | "promptIds"
  | "pages"
  | "windowDays"
  | "criteria"
  | "scope"
>;

export const actions = pgTable(
  "actions",
  {
    ...scopedId(),
    proposalId: uuid("proposal_id").notNull(),
    revision: integer("revision").notNull().default(1),
    status: text("status")
      .$type<TrackedAction["status"]>()
      .notNull()
      .default("accepted"),
    acceptedAt: time("accepted_at").notNull().defaultNow(),
    acceptedBy: text("accepted_by").notNull(),
    ownerId: text("owner_id").notNull(),
    ownerName: text("owner_name").notNull(),
    dueDate: date("due_date"),
    plan: jsonb("plan").$type<Plan>().notNull(),
    inspection: jsonb("inspection").$type<{ taskId: string; url: string }>(),
  },
  (t) => [
    unique("action_scope").on(t.workspaceId, t.projectId, t.id),
    uniqueIndex("accepted_proposal")
      .on(t.proposalId)
      .where(sql`status<>'returned'`),
    check(
      "action_state",
      sql`${t.revision}>0 and ${t.status} in ('accepted','verified','tracking','paused','closed','returned')`,
    ),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.proposalId],
      foreignColumns: [
        proposals.workspaceId,
        proposals.projectId,
        proposals.id,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const deployments = pgTable(
  "deployments",
  {
    ...scopedId(),
    actionId: uuid("action_id").notNull(),
    url: text("url").notNull(),
    publishedAt: time("published_at").notNull(),
    verifiedAt: time("verified_at").notNull(),
    afterId: uuid("after_id").notNull(),
    proof: jsonb("proof")
      .$type<{
        beforeId: string | null;
        beforeHash: string | null;
        afterHash: string;
        newPage: boolean;
        rollback: boolean;
        confirmation: string | null;
      }>()
      .notNull(),
    baseline: jsonb("baseline").$type<OutcomeBaseline>().notNull(),
  },
  (t) => [
    unique("deployment_scope").on(t.workspaceId, t.projectId, t.id),
    unique("deployment_version").on(t.actionId, t.afterId),
    unique("deployment_time").on(t.actionId, t.publishedAt),
    check("deployment_timing", sql`${t.verifiedAt}>=${t.publishedAt}`),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.actionId],
      foreignColumns: [actions.workspaceId, actions.projectId, actions.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const experiments = pgTable(
  "experiments",
  {
    ...scopedId(),
    deploymentId: uuid("deployment_id").notNull().unique(),
    startedAt: time("started_at").notNull().defaultNow(),
    endedAt: time("ended_at"),
  },
  (t) => [
    unique("experiment_scope").on(t.workspaceId, t.projectId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.deploymentId],
      foreignColumns: [
        deployments.workspaceId,
        deployments.projectId,
        deployments.id,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const outcomeReadings = pgTable(
  "outcome_readings",
  {
    ...scopedId(),
    experimentId: uuid("experiment_id").notNull(),
    observedAt: time("observed_at").notNull(),
    data: jsonb("data").$type<OutcomeReading>().notNull(),
  },
  (t) => [
    index("reading_history").on(t.experimentId, t.observedAt),
    foreignKey({
      columns: [t.workspaceId, t.projectId, t.experimentId],
      foreignColumns: [
        experiments.workspaceId,
        experiments.projectId,
        experiments.id,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();
