import { z } from "zod/mini";
import { crawlPage, siteDigest } from "./crawl";
import { workflowHistory } from "./workflows";
import { websiteProfile } from "./website-profile";
import { resourceId } from "./workspaces";

const count = z.int().check(z.nonnegative());
const time = z.iso.datetime({ offset: true });
const optionalText = z.nullable(z.string());
export const siteDesign = z.object({
  colors: z.array(z.string()),
  fonts: z.array(z.string()),
  logo: optionalText,
  screenshot: z.boolean(),
});
export const inventorySource = z.enum(["sitemap", "bfs", "repo"]);
export const inventoryPage = z.object({
  ...z.omit(crawlPage, { text: true }).shape,
  version: z.int().check(z.positive()),
  change: z.enum(["new", "changed", "unchanged"]),
  sample: z.string(),
});
export const inventorySnapshot = z.object({
  id: resourceId,
  at: time,
  source: inventorySource,
  url: z.string(),
  truncated: z.boolean(),
  digest: siteDigest,
  pages: z.array(inventoryPage),
  removed: z.array(z.string()),
  design: siteDesign,
});
export const websiteInventory = z.object({
  id: resourceId,
  status: z.enum([
    "idle",
    "queued",
    "running",
    "completed",
    "failed",
    "cancelled",
  ]),
  attempts: count,
  startedAt: z.nullable(time),
  finishedAt: z.nullable(time),
  nextAt: z.nullable(time),
  error: optionalText,
  processed: count,
  skipped: z.array(z.object({ url: z.string(), reason: z.string() })),
  notes: z.array(z.string()),
  snapshot: z.nullable(inventorySnapshot),
  profile: z.nullable(websiteProfile),
  profileLocked: z.boolean(),
  canReconcile: z.boolean(),
  profileStatus: z.enum([
    "idle",
    "queued",
    "running",
    "completed",
    "unavailable",
    "failed",
    "uncertain",
  ]),
  profileError: optionalText,
});
export const websiteInventoryState = z.object({
  service: workflowHistory.shape.service,
  inventory: z.nullable(websiteInventory),
});
export const inventoryAction = z.strictObject({ id: resourceId });
export const inventoryEdit = z.strictObject({
  id: z.nullable(resourceId),
  profile: websiteProfile,
});
export type WebsiteInventory = z.infer<typeof websiteInventory>;
export type WebsiteInventoryState = z.infer<typeof websiteInventoryState>;
export type InventorySnapshot = z.infer<typeof inventorySnapshot>;
export type SiteDesign = z.infer<typeof siteDesign>;
