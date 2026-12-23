import { z } from "zod/mini";
import { item } from "./text";

const url = item(2048);
const names = z.array(item(160)).check(z.maxLength(40));
export const pageAuditInput = z.strictObject({
  url,
  owned: z.boolean(),
  company: item(160),
  aliases: names,
  products: names,
  exclusions: names,
});

const check = z.object({
  key: item(40),
  label: item(80),
  state: z.enum(["pass", "fail", "unknown"]),
  evidence: item(2400),
});
const code = z.int().check(z.gte(100), z.lte(599));
const redirect = z.object({
  from: url,
  to: url,
  status: code,
  observedAt: z.iso.datetime(),
});
export const pageAudit = z.object({
  originalUrl: url,
  observedAt: z.iso.datetime(),
  paidEvidence: z.nullable(item(300)),
  finalUrl: z.nullable(url),
  status: z.enum(["ready", "incomplete", "blocked", "unreadable"]),
  reason: z.nullable(item(128)),
  httpStatus: z.nullable(code),
  title: z.nullable(item(240)),
  excerpt: z.nullable(item(2000)),
  fingerprint: z.nullable(z.string().check(z.regex(/^[a-f0-9]{64}$/))),
  textFingerprint: z.optional(z.string().check(z.regex(/^[a-f0-9]{64}$/))),
  canonicalUrl: z.nullable(url),
  language: z.nullable(item(35)),
  headings: z.array(item(240)).check(z.maxLength(12)),
  redirects: z.array(redirect).check(z.maxLength(5)),
  checks: z.array(check).check(z.maxLength(20)),
  score: z.nullable(z.int().check(z.gte(0), z.lte(100))),
  internalLinks: z.array(url).check(z.maxLength(50)),
  sitemap: z.array(url).check(z.maxLength(50)),
  boundary: item(512),
  articleStatus: z.enum([
    "included",
    "correction",
    "verified_omission",
    "outside_scope",
    "unknown",
  ]),
  articleEvidence: item(500),
  renderingRequired: z.nullable(z.boolean()),
});
export type PageAuditInput = z.infer<typeof pageAuditInput>;
export type PageAudit = z.infer<typeof pageAudit>;
