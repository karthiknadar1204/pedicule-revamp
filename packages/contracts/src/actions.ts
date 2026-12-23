import { z } from "zod/mini";
import { proposal } from "./insights";
import { outcomeReading } from "./outcome-reading";
import { item } from "./text";
import { memberId, resourceId } from "./workspaces";

const revision = z.int().check(z.positive());
const timestamp = z.iso.datetime({ offset: true });
const assignment = {
  ownerId: memberId,
  dueDate: z.nullable(
    z.iso.date().check(z.refine((s) => !s.startsWith("0000"))),
  ),
};
const plan = { ...assignment, scope: item(500), criteria: item(500) };
export const acceptAction = z.strictObject({ revision, ...plan });
export type AcceptAction = z.infer<typeof acceptAction>;
const publication = {
  publishedAt: timestamp,
  confirmation: z.nullable(item(500)),
  rollback: z.boolean(),
};
export const actionUpdate = z.discriminatedUnion("op", [
  z.strictObject({ revision, op: z.literal("assign"), ...assignment }),
  z.strictObject({ revision, op: z.literal("inspect"), url: item(2048) }),
  z.strictObject({ revision, op: z.literal("verify"), ...publication }),
  z.strictObject({
    revision,
    op: z.enum([
      "start",
      "pause",
      "resume",
      "measure",
      "close",
      "reopen",
      "return",
    ]),
  }),
]);
export type ActionUpdate = z.infer<typeof actionUpdate>;
const deployment = z.object({
  ...publication,
  id: resourceId,
  url: z.string(),
  verifiedAt: timestamp,
  beforeId: z.nullable(resourceId),
  afterId: resourceId,
  newPage: z.boolean(),
  startedAt: z.nullable(timestamp),
  endedAt: z.nullable(timestamp),
  readings: z.array(outcomeReading),
});
export type Deployment = z.infer<typeof deployment>;
export const trackedAction = z.object({
  ...plan,
  id: resourceId,
  revision,
  status: z.enum([
    "accepted",
    "verified",
    "tracking",
    "paused",
    "closed",
    "returned",
  ]),
  ownerName: z.string(),
  acceptedAt: timestamp,
  acceptedBy: z.string(),
  proposal,
  timeZone: z.string(),
  promptIds: z.array(resourceId),
  pages: z.array(z.string()),
  windowDays: z.literal(28),
  inspection: z.nullable(
    z.object({
      taskId: resourceId,
      observedAt: z.nullable(timestamp),
      directUrl: z.nullable(z.string()),
      url: z.string(),
      state: z.enum(["pending", "ready", "missing", "failed"]),
    }),
  ),
  deployments: z.array(deployment),
});
export type TrackedAction = z.infer<typeof trackedAction>;
export const actionReport = z.object({
  actorId: memberId,
  members: z.array(z.object({ id: memberId, name: z.string() })),
  actions: z.array(trackedAction),
});
export type ActionReport = z.infer<typeof actionReport>;
