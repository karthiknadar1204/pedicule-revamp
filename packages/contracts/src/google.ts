import { z } from "zod/mini";
import { resourceId } from "./workspaces";

export const googleServiceName = z.enum(["search", "analytics"]);
export type GoogleService = z.infer<typeof googleServiceName>;
export const googleFailure = z.enum([
  "reconnect",
  "forbidden",
  "quota",
  "retry",
  "invalid",
]);
export type GoogleFailure = z.infer<typeof googleFailure>;
const text = z.string().check(z.minLength(1), z.maxLength(2048));
export const googleProperty = z.strictObject({
  service: googleServiceName,
  id: text,
  name: text,
  siteUrl: z.nullable(text),
  timeZone: text,
  streamId: z.nullable(text),
});
export const googlePropertiesList = z.array(googleProperty);
export type GoogleProperty = z.infer<typeof googleProperty>;
export type GoogleTokens = {
  subject: string;
  email: string;
  refreshToken: string | null;
  accessToken: string;
  expiresAt: Date;
  scopes: string[];
  services: GoogleService[];
};
export type GoogleRefresh = Pick<
  GoogleTokens,
  "accessToken" | "refreshToken" | "expiresAt"
>;
export type GoogleReportKind =
  "totals" | "pages" | "queries" | "pairs" | "sessions" | "events";
export type GoogleRequest = {
  property: GoogleProperty;
  report: GoogleReportKind;
  from: string;
  to: string;
  offset: number;
  inspectionPages?: string[];
};
export type GoogleRow = {
  country?: string;
  device?: string;
  date: string;
  key: string;
  source: string;
  clicks: number;
  impressions: number;
  position: number | null;
  sessions: number;
  keyEvents: number;
  signups: number;
  purchases: number;
};
export const googleInspection = z.object({
  page: z.string(),
  verdict: z.nullable(z.string()),
  coverage: z.nullable(z.string()),
  lastCrawledAt: z.nullable(z.string()),
  checkedAt: z.string(),
  error: z.nullable(z.string()),
});
export type GoogleInspection = z.infer<typeof googleInspection>;
export type GoogleBatch = {
  inspections?: GoogleInspection[];
  rows: GoogleRow[];
  next: number | null;
  limited: boolean;
};

export const googleGrant = z.object({
  id: resourceId,
  email: z.string(),
  services: z.array(googleServiceName),
  reconnect: z.boolean(),
  affected: z.array(
    z.object({
      linkId: resourceId,
      projectName: z.string(),
      service: googleServiceName,
    }),
  ),
  canRevoke: z.boolean(),
});
export type GoogleGrant = z.infer<typeof googleGrant>;
const date = z.iso.date();
export const googleLink = z.object({
  id: resourceId,
  grantId: resourceId,
  property: googleProperty,
  status: z.enum(["queued", "syncing", "ready", "failed"]),
  error: z.nullable(googleFailure),
  lastSyncedAt: z.nullable(z.string()),
  from: z.nullable(date),
  to: z.nullable(date),
  limited: z.boolean(),
});
export type GoogleLink = z.infer<typeof googleLink>;
export const googleStatus = z.object({
  configured: z.boolean(),
  siteUrl: z.nullable(z.string()),
  grants: z.array(googleGrant),
  links: z.array(googleLink),
});
export type GoogleStatus = z.infer<typeof googleStatus>;
const search = {
  clicks: z.number(),
  impressions: z.number(),
  ctr: z.nullable(z.number()),
  position: z.nullable(z.number()),
};
const analytics = {
  sessions: z.number(),
  keyEvents: z.number(),
  signups: z.number(),
  purchases: z.number(),
};
export const googleTraffic = z.object({
  from: date,
  to: date,
  links: z.array(googleLink),
  search: z.nullable(z.object(search)),
  analytics: z.nullable(z.object(analytics)),
  pages: z.array(
    z.object({
      page: z.string(),
      citations: z.number(),
      assistants: z.array(z.string()),
      clicks: z.nullable(z.number()),
      impressions: z.nullable(z.number()),
      ctr: z.nullable(z.number()),
      position: z.nullable(z.number()),
      sessions: z.nullable(z.number()),
      keyEvents: z.nullable(z.number()),
      signups: z.nullable(z.number()),
      purchases: z.nullable(z.number()),
    }),
  ),
  queries: z.array(z.object({ query: z.string(), ...search })),
  sources: z.array(z.object({ source: z.string(), ...analytics })),
  truncated: z.boolean(),
});
export type GoogleTraffic = z.infer<typeof googleTraffic>;

export function googleMatch(siteUrl: string | null, property: GoogleProperty) {
  if (!siteUrl) return false;
  const site = URL.parse(siteUrl);
  if (!site?.hostname) return false;
  if (property.service === "search" && property.id.startsWith("sc-domain:")) {
    const domain = property.id.slice("sc-domain:".length).toLowerCase();
    return site.hostname === domain || site.hostname.endsWith("." + domain);
  }
  const target = property.service === "search" ? property.id : property.siteUrl;
  const url = target ? URL.parse(target) : null;
  if (!url || site.origin !== url.origin) return false;
  return (
    property.service === "analytics" || site.pathname.startsWith(url.pathname)
  );
}

export const googleStart = z.strictObject({
  workspaceId: resourceId,
  projectId: resourceId,
  services: z.array(googleServiceName).check(
    z.minLength(1),
    z.maxLength(2),
    z.refine((items) => new Set(items).size === items.length),
  ),
});
export const googleIntent = z.strictObject({
  ...googleStart.shape,
  actorId: text,
  sessionId: text,
  state: text,
  verifier: text,
  expires: z.number(),
});
export const googleDiscovery = z.strictObject({
  grantId: resourceId,
  service: googleServiceName,
});
export const googleSelection = z.strictObject({
  grantId: resourceId,
  property: googleProperty,
});
export const googleLinkAction = z.strictObject({ linkId: resourceId });
export const googleRevocation = z.strictObject({
  grantId: resourceId,
  confirmedLinkIds: z.array(resourceId).check(z.maxLength(500)),
});
export const googleWindow = z.strictObject({
  snapshotId: resourceId,
  from: date,
  to: date,
});
