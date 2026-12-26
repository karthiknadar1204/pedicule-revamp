import { z } from "zod/mini";
import { modelRoles } from "./automation";
import { resourceId } from "./workspaces";

const mode = z.enum(["access", "test"]);
const role = z.enum(modelRoles);
const model = z.string().check(z.minLength(1), z.maxLength(160));
const date = z.iso.datetime({ offset: true });

export const startWorkflow = z.strictObject({
  requestKey: resourceId,
  connectionId: resourceId,
  version: z.int().check(z.positive()),
  mode,
  role,
  model,
});
export const reconcileWorkflow = z.strictObject({
  responseId: z.string().check(z.regex(/^resp_[A-Za-z0-9_-]{1,200}$/)),
});
export const workflowEvent = z.strictObject({
  id: resourceId,
  resource: resourceId,
  generation: z.int().check(z.positive()),
});
export const workflowStage = z.enum(["probe", "submit", "collect", "finish"]);
export const workflowStatus = z.enum([
  "queued",
  "running",
  "waiting",
  "uncertain",
  "failed",
  "cancelled",
  "completed",
]);
export const workflowOperation = z.object({
  id: resourceId,
  role,
  model,
  mode,
  status: workflowStatus,
  stage: workflowStage,
  attempts: z.int().check(z.nonnegative()),
  createdAt: date,
  updatedAt: date,
  nextAt: z.nullable(date),
  responseId: z.nullable(z.string()),
  costMicros: z.nullable(z.int().check(z.nonnegative())),
  error: z.nullable(z.string()),
  stalled: z.boolean(),
  canCancel: z.boolean(),
  canRetry: z.boolean(),
  canReconcile: z.boolean(),
});
const count = z.int().check(z.nonnegative());
export const workflowHistory = z.object({
  queue: z.object({
    pending: count,
    inFlight: count,
    failed: count,
    failedKinds: z.array(mode),
    wedged: count,
    oldestPendingMinutes: z.nullable(count),
  }),
  service: z.enum([
    "disabled",
    "misconfigured",
    "offline",
    "ready",
    "outdated",
  ]),
  operations: z.array(workflowOperation),
});

export type WorkflowEvent = z.infer<typeof workflowEvent>;
export type StartWorkflow = z.infer<typeof startWorkflow>;
export type WorkflowOperation = z.infer<typeof workflowOperation>;
export type WorkflowHistory = z.infer<typeof workflowHistory>;
