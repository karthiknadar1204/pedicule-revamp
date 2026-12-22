import { z } from "zod/mini";
import { resourceId } from "./workspaces";

const period = z.enum(["all", "30d"]);
const count = z.int().check(z.nonnegative());

export const summaryInput = z.strictObject({ requestKey: resourceId, period });
export const summaryResult = z.object({
  events: count,
  renames: count,
  scheduleChanges: count,
});
export const task = z.object({
  id: resourceId,
  workspaceId: resourceId,
  projectId: resourceId,
  period,
  status: z.enum(["queued", "running", "completed", "cancelled", "review"]),
  attempts: count,
  lastError: z.nullable(z.string()),
  createdAt: z.string(),
  finishedAt: z.nullable(z.string()),
  result: z.nullable(summaryResult),
});
export type SummaryPeriod = z.infer<typeof period>;
export type SummaryInput = z.infer<typeof summaryInput>;
export type SummaryResult = z.infer<typeof summaryResult>;
export type Task = z.infer<typeof task>;
