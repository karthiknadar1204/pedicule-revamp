import { z } from "zod/mini";
import { hostname } from "./sites";

const collection = z.enum(["worker", "logs"]);
export type SiteSource = z.infer<typeof collection>;
const id = z.string().check(z.regex(/^[a-zA-Z0-9_-]{8,96}$/));
const at = z.iso.datetime().check(
  z.maxLength(32),
  z.refine((value) => !value.startsWith("0000")),
);
const count = z.int().check(z.nonnegative());
const path = z
  .string()
  .check(z.maxLength(512), z.regex(/^\/(?!\/)[^?#\\\s@\p{Cc}]*$/u));
const request = {
  path,
  status: z.int().check(z.minimum(100), z.maximum(599)),
  source: z.string().check(z.regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,39}$/)),
  kind: z.enum(["crawler", "agent", "automation", "referral"]),
  confidence: z.enum(["claimed", "verified", "observed"]),
};
export const siteEvent = z.strictObject({ id, at, ...request });
export type SiteEvent = z.infer<typeof siteEvent>;
const gap = {
  at,
  reason: z.enum(["offline", "missing_logs", "cache", "limit"]),
  count: z.int().check(z.minimum(1), z.maximum(2147483647)),
};
export const siteGap = z.strictObject({ id, ...gap });
export type SiteGap = z.infer<typeof siteGap>;
export const siteBatch = z
  .strictObject({
    hostname,
    collection,
    events: z.array(siteEvent).check(z.maxLength(100)),
    gaps: z.array(siteGap).check(z.maxLength(100)),
  })
  .check(
    z.refine(({ events, gaps }) => {
      const size = events.length + gaps.length;
      return size > 0 && size <= 100;
    }),
  );
export type SiteBatch = z.infer<typeof siteBatch>;
export const siteReceipt = z.object({
  accepted: count,
  duplicates: count,
  gaps: count,
});
export type SiteReceipt = z.infer<typeof siteReceipt>;
export const siteIssue = z.strictObject({
  hostname,
  collection,
  rotate: z.boolean(),
});
export const siteRevoke = z.strictObject({ hostname });
export const siteCollector = z.object({
  hostname,
  verified: z.boolean(),
  collection: z.nullable(collection),
  issuedAt: z.nullable(at),
  lastReceivedAt: z.nullable(at),
});
export const siteCollectors = z.array(siteCollector);
export type SiteCollector = z.infer<typeof siteCollector>;
export const siteTraffic = z.object({
  collectors: siteCollectors,
  rows: z.array(
    z.object({ hostname, collection, ...request, count, lastAt: at }),
  ),
  gaps: z.array(z.object({ hostname, ...gap })),
  truncated: z.boolean(),
});
export type SiteTraffic = z.infer<typeof siteTraffic>;
export { rebuildInput as siteReportWindow } from "./reports";
