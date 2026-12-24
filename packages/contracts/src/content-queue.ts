import { z } from "zod/mini";
import { keywordCountry } from "./keywords";
import { opportunity, opportunityReport } from "./opportunities";
import { researchSheet } from "./research";
import { resourceId } from "./workspaces";

const page = { title: z.string(), url: z.string() };
const timestamp = z.iso.datetime({ offset: true });
const revision = z.int().check(z.positive());
const state = z.enum([
  "discovered",
  "selected",
  "researching",
  "writing",
  "verifying",
  "publishing",
  "live",
  "measuring",
  "paused",
  "dismissed",
  "closed",
]);
export const contentBrief = z.object({
  id: resourceId,
  workspaceId: resourceId,
  projectId: resourceId,
  country: keywordCountry,
  createdAt: timestamp,
  from: z.iso.date(),
  to: z.iso.date(),
  timeZone: z.string(),
  policy: z.object({
    grantId: resourceId,
    authorizedBy: z.string(),
    authorizedAt: timestamp,
    repository: z.string(),
    repositoryId: z.number(),
    branch: z.string(),
    sha: z.string(),
    permission: z.literal("briefs_only"),
    version: z.literal(1),
  }),
  topic: opportunity,
  context: z.omit(opportunityReport, { topics: true }),
  audience: z.array(z.string()),
  destination: z.nullable(z.string()),
  outline: z.array(z.string()),
  internalLinks: z.array(z.object(page)),
  recentGuides: z.array(
    z.object({ ...page, opening: z.string(), headings: z.array(z.string()) }),
  ),
  measurement: z.string(),
  research: z.optional(researchSheet),
  estimatedCostMicros: z.literal(0),
});
export const queueItem = z.object({
  id: resourceId,
  actionId: resourceId,
  proposalId: resourceId,
  title: z.string(),
  country: keywordCountry,
  category: opportunity.shape.action,
  state,
  phase: z.optional(
    z.nullable(
      z.enum([
        "queued",
        "researching",
        "awaiting plan",
        "planned",
        "writing",
        "verifying",
        "ready",
        "blocked",
        "other",
      ]),
    ),
  ),
  research: z.optional(
    z.enum(["pending", "researching", "ready", "insufficient", "expired"]),
  ),
  priority: z.int(),
  score: z.int(),
  createdAt: timestamp,
  revision,
});
export const contentQueue = z.object({
  items: z.array(queueItem),
  automation: z.enum(["active", "revoked", "inactive"]),
  manage: z.boolean(),
  control: z.boolean(),
  repository: z.nullable(z.string()),
  grantId: z.nullable(resourceId),
});
export const queueUpdate = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.enum(["pause", "resume", "dismiss", "up", "down"]),
    id: resourceId,
    revision,
  }),
  z.strictObject({ op: z.enum(["revoke", "enable"]), grantId: resourceId }),
]);
export type ContentBrief = z.infer<typeof contentBrief>;
export type ContentQueue = z.infer<typeof contentQueue>;
export type QueueItem = z.infer<typeof queueItem>;
export type QueueUpdate = z.infer<typeof queueUpdate>;
