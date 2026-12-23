import { z } from "zod/mini";
import { resourceId } from "./workspaces";
import { bounded, item } from "./text";

const list = (max: number, length: number) =>
  z.array(item(length)).check(
    z.maxLength(max),
    z.refine(
      (values) =>
        new Set(values.map((value) => value.toLowerCase())).size ===
        values.length,
    ),
  );

export function normalizeWebsite(input: string) {
  const text = input.trim();
  if (
    !text ||
    /[\\\s\p{Cc}]/u.test(text) ||
    text.startsWith("/") ||
    text.length > 2048
  )
    return null;
  const url = URL.parse(text.includes("://") ? text : "https://" + text);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port
  )
    return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    host.length > 253 ||
    !host.includes(".") ||
    !/[a-z]/.test(host.split(".").at(-1)!) ||
    !host
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    return null;
  url.hostname = host;
  url.hash = "";
  url.search = "";
  return url.href.length <= 2048 ? url : null;
}

export function insideWebsite(site: string, value: string) {
  const root = normalizeWebsite(site);
  const page = normalizeWebsite(value);
  if (!root || !page) return false;
  const host = (url: URL) => url.hostname.replace(/^www\./, "");
  if (host(root) !== host(page)) return false;
  const path = (url: URL) => {
    if (/%(?:2f|25|5c|3f|23|00)/i.test(url.pathname)) return null;
    try {
      return decodeURIComponent(url.pathname)
        .normalize("NFC")
        .replace(/\/+$/, "");
    } catch {
      return null;
    }
  };
  const base = path(root);
  const target = path(page);
  return (
    base !== null &&
    target !== null &&
    (target === base || target.startsWith(base + "/"))
  );
}

export const hostname = item(253).check(
  z.refine(
    (value) => normalizeWebsite(value)?.hostname === value.toLowerCase(),
  ),
);
export const domainInput = z.strictObject({
  url: item(2048).check(z.refine((value) => normalizeWebsite(value) !== null)),
  separate: z.optional(z.boolean()),
});
const method = z.enum(["dns", "file"]);
export const challengeInput = z.strictObject({ hostname, method });
const challenge = z.object({
  id: resourceId,
  method,
  value: item(160),
  expiresAt: z.string(),
  verifiedAt: z.nullable(z.string()),
});
const siteDomain = z.object({
  hostname,
  status: z.enum(["unverified", "pending", "verified", "invalid", "expired"]),
  checking: z.boolean(),
  challenge: z.nullable(challenge),
  lastError: z.nullable(z.string()),
});
export const siteRead = z.object({
  status: z.enum([
    "ready",
    "blocked",
    "unreadable",
    "redirected",
    "incomplete",
  ]),
  reason: z.nullable(bounded(128)),
  originalUrl: item(2048),
  finalUrl: z.nullable(bounded(2048)),
  name: z.nullable(bounded(160)),
  description: z.nullable(bounded(1000)),
  language: z.nullable(bounded(35)),
  canonicalUrl: z.nullable(bounded(2048)),
  headings: z.array(bounded(240)).check(z.maxLength(12)),
  excerpt: z.nullable(bounded(2000)),
  fingerprint: z.nullable(z.string().check(z.regex(/^[a-f0-9]{64}$/))),
  candidates: z.array(item(2048)).check(z.maxLength(50)),
});

export const brandNames = z
  .strictObject({
    aliases: list(20, 120),
    exclusions: list(20, 120),
  })
  .check(
    z.refine(({ aliases, exclusions }) => {
      const names = new Set(aliases.map((name) => name.toLowerCase()));
      return exclusions.every((name) => !names.has(name.toLowerCase()));
    }),
  );

const profile = z.strictObject({
  company: bounded(160),
  brandNames: z.optional(brandNames),
  market: bounded(120),
  language: bounded(35),
  timeZone: bounded(80),
  description: bounded(1000),
  exclusions: list(50, 2048),
  subdomains: z.array(hostname).check(
    z.maxLength(20),
    z.refine(
      (values) =>
        new Set(values.map((v) => v.toLowerCase())).size === values.length,
    ),
  ),
  products: list(20, 120),
  reviewed: z.boolean(),
});
export const profileInput = profile.check(
  z.refine((data) => {
    if (!data.reviewed) return true;
    if (!data.company || !data.market || !data.language || !data.timeZone)
      return false;
    try {
      Intl.getCanonicalLocales(data.language);
      new Intl.DateTimeFormat("en", { timeZone: data.timeZone });
      return true;
    } catch {
      return false;
    }
  }),
);
export const siteState = z.object({
  url: item(2048),
  hostname,
  profile,
  domains: z.array(siteDomain),
  read: z.nullable(siteRead),
  readAt: z.nullable(z.string()),
  reading: z.boolean(),
  edited: z.boolean(),
  monitoringAllowed: z.boolean(),
});
export type DomainInput = z.infer<typeof domainInput>;
export type ChallengeInput = z.infer<typeof challengeInput>;
export type SiteProfile = z.infer<typeof profile>;
export type SiteDomain = z.infer<typeof siteDomain>;
export type SiteState = z.infer<typeof siteState>;
export type SiteRead = z.infer<typeof siteRead>;
