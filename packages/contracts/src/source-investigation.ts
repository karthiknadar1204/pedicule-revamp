import { z } from "zod/mini";
import { pageAudit } from "./page-audit";
import { sourceReport } from "./source-report";
import { item } from "./text";
import { resourceId } from "./workspaces";

export const inspectSource = z.strictObject({
  url: item(2048),
  market: item(120),
  requestKey: resourceId,
});
export const reviewSource = z.strictObject({
  versionId: resourceId,
  decision: pageAudit.shape.articleStatus,
  evidence: item(500),
});
const sourceReview = z.object({
  ...reviewSource.shape,
  actorName: item(256),
  createdAt: z.iso.datetime(),
});
const sourceVersion = z.object({
  id: resourceId,
  observedAt: z.iso.datetime(),
  market: item(120),
  snapshotId: resourceId,
  audit: pageAudit,
});
const sourcePage = z.object({
  url: item(2048),
  owned: z.boolean(),
  rival: z.nullable(item(160)),
  origins: z.array(z.string()),
  firstSeen: z.iso.datetime(),
  market: item(120),
  markets: z.array(item(120)),
  status: z.enum([
    "unread",
    "queued",
    "running",
    "completed",
    "review",
    "cancelled",
  ]),
  versions: z.array(sourceVersion),
  reviews: z.array(sourceReview),
});
export const sourceInvestigation = z.object({
  report: sourceReport,
  inventory: z.array(sourcePage),
  market: item(120),
  company: item(160),
  boundary: z.string(),
});
export type InspectSource = z.infer<typeof inspectSource>;
export type ReviewSource = z.infer<typeof reviewSource>;
export type SourceReview = z.infer<typeof sourceReview>;
export type SourceVersion = z.infer<typeof sourceVersion>;
export type SourcePage = z.infer<typeof sourcePage>;
export type SourceInvestigation = z.infer<typeof sourceInvestigation>;
