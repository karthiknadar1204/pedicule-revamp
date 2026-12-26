import type {
  ResearchReport,
  ResearchRequest,
  ResearchSchedule,
  ResearchReceipt,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  jsonb,
  timestamp,
  foreignKey,
  index,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { projects } from "./workspace-schema";
import type { ResearchInput } from "./research-input";
import type { runResearchEngine } from "./research-engine";

export type ResearchSettings = ResearchSchedule & {
  owner: string;
  authorization: string;
};
export type Checkpoint = {
  ids: string[];
  reused: string[];
  receipts: ResearchReceipt[];
};
export type ResearchResult = Omit<
  ResearchReport,
  | keyof ResearchRequest
  | "status"
  | "createdAt"
  | "scheduled"
  | "finishedAt"
  | "country"
  | "language"
  | "receipts"
  | "step"
  | "reason"
> & {
  engine: Awaited<ReturnType<typeof runResearchEngine>> | null;
};
const time = (key: string) => timestamp(key, { withTimezone: true });
export const researchRuns = pgTable(
  "research_runs",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    requesterId: text("requester_id").notNull(),
    request: jsonb("request")
      .$type<ResearchRequest & { scheduled: boolean }>()
      .notNull(),
    input: jsonb("input").$type<ResearchInput>().notNull(),
    status: text("status").$type<ResearchReport["status"]>().notNull(),
    step: text("step"),
    reason: text("reason"),
    checkpoints: jsonb("checkpoints")
      .$type<Record<string, Checkpoint>>()
      .notNull()
      .default({}),
    result: jsonb("result").$type<ResearchResult>(),
    createdAt: time("created_at").notNull().defaultNow(),
    nextAt: time("next_at"),
    finishedAt: time("finished_at"),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [projects.workspaceId, projects.id],
    }).onDelete("cascade"),
    index("research_history").on(t.workspaceId, t.projectId, t.createdAt),
    uniqueIndex("research_active")
      .on(t.projectId)
      .where(sql`next_at is not null`),
    index("research_due")
      .on(t.nextAt)
      .where(sql`next_at is not null`),
    check(
      "research_status",
      sql`status in ('queued','running','completed','failed','skipped') and (status in ('queued','running'))=(next_at is not null) and (finished_at is null)=(next_at is not null) and (status <> 'completed' or result is not null)`,
    ),
  ],
).enableRLS();
export type ResearchRun = typeof researchRuns.$inferSelect;
