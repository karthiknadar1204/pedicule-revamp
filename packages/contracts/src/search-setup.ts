import { z } from "zod/mini";
import { googleMatch, type GoogleProperty } from "./google";
import { resourceId } from "./workspaces";

export const searchSetupScopes = [
  "https://www.googleapis.com/auth/webmasters",
  "https://www.googleapis.com/auth/siteverification",
] as const;

export function hasSearchSetupAccess(scopes: string[]) {
  return searchSetupScopes.every((scope) => scopes.includes(scope));
}

export function searchCandidates(address: string) {
  const url = URL.parse(address);
  if (!url || !["http:", "https:"].includes(url.protocol)) return [];
  const folder = url.pathname.replace(/\/+$/, "");
  const prefix = url.origin + folder + "/";
  if (folder) return [prefix];
  const host = url.hostname.replace(/^www\./, "");
  return [
    ...new Set([
      "sc-domain:" + host,
      prefix,
      "https://" + host + "/",
      "https://www." + host + "/",
      "http://" + host + "/",
      "http://www." + host + "/",
    ]),
  ];
}

export function matchesSearchProperty(
  address: string,
  property: GoogleProperty,
) {
  if (property.service !== "search") return false;
  if (searchCandidates(address).includes(property.id)) return true;
  return (
    URL.parse(address)?.pathname === "/" &&
    property.id.startsWith("sc-domain:") &&
    googleMatch(address, property)
  );
}

export function chooseSearchProperty(
  siteUrl: string,
  properties: GoogleProperty[],
  currentId: string | null,
): GoogleProperty | null {
  const candidates = searchCandidates(siteUrl);
  const available = new Map(
    properties.filter((p) => p.service === "search").map((p) => [p.id, p]),
  );
  const current = currentId && available.get(currentId);
  if (current && matchesSearchProperty(siteUrl, current)) return current;
  for (const id of candidates) {
    const match = available.get(id);
    if (match) return match;
  }
  return null;
}

export const sitemapHealth = z.object({
  sitemap: z.string(),
  lastReadAt: z.nullable(z.string()),
  submittedAt: z.nullable(z.string()),
  pending: z.boolean(),
  errors: z.int().check(z.nonnegative()),
  warnings: z.int().check(z.nonnegative()),
  stale: z.boolean(),
  checkedAt: z.string(),
  canSubmit: z.boolean(),
});
export type SitemapHealth = z.infer<typeof sitemapHealth>;
export const googleSitemapSubmission = z.strictObject({
  linkId: resourceId,
  sitemap: z.string(),
});
const destination = z.strictObject({
  repository: z.string(),
  branch: z.string(),
  file: z.string(),
  sha: z.string(),
});
export type VerificationDestination = z.infer<typeof destination>;
export const googlePropertySetup = z.strictObject({
  grantId: resourceId,
  siteUrl: z.string(),
  confirmation: z.optional(destination),
  waitingFor: z.optional(z.string()),
});
export type GooglePropertySetup = z.infer<typeof googlePropertySetup>;
export const googleVerification = z.object({
  status: z.enum(["ready", "review", "waiting", "manual"]),
  url: z.string(),
  file: z.nullable(z.string()),
  destination: z.nullable(destination),
});
export type GoogleVerification = z.infer<typeof googleVerification>;
