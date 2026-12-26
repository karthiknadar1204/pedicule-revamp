import type { RepositoryInspection } from "./inspection";
import { googleMatch, type GoogleProperty } from "./google";
import { normalizeWebsite } from "./sites";
import { z } from "zod/mini";
import type { Qualification } from "./qualification";
import type { SetupGithubStatus, SetupRepository } from "./setup-github";
import { resourceId } from "./workspaces";
import { bounded, item } from "./text";

export const setupMarkets = [
  { country: "US", locationCode: 2840, languages: ["en", "es"] },
  { country: "GB", locationCode: 2826, languages: ["en"] },
  { country: "CA", locationCode: 2124, languages: ["en", "fr"] },
  { country: "AU", locationCode: 2036, languages: ["en"] },
  { country: "DE", locationCode: 2276, languages: ["de", "en"] },
  { country: "FR", locationCode: 2250, languages: ["fr", "en"] },
  { country: "ES", locationCode: 2724, languages: ["es", "en"] },
  { country: "IT", locationCode: 2380, languages: ["it", "en"] },
  { country: "NL", locationCode: 2528, languages: ["nl", "en"] },
  { country: "IL", locationCode: 2376, languages: ["he", "en"] },
  { country: "IN", locationCode: 2356, languages: ["en", "hi"] },
  { country: "BR", locationCode: 2076, languages: ["pt", "en"] },
  { country: "PL", locationCode: 2616, languages: ["pl", "en"] },
  { country: "SE", locationCode: 2752, languages: ["sv", "en"] },
];
export const articleTypes = [
  "tutorial",
  "comparison",
  "data-study",
  "opinion",
  "reference",
] as const;
export const articleBlocks = [
  "cover",
  "tldr",
  "comparison_table",
  "visuals",
  "faq",
] as const;
export type SetupPreferences = {
  company: string;
  description: string;
  country: string;
  language: string;
  launchDate: string | null;
  review: boolean;
  houseRules: string;
  ownerFacts: string[];
  disabledTypes: string[];
  disabledBlocks: string[];
};
export const setupAddress = z.strictObject({
  url: item(2048),
  workspaceId: z.optional(resourceId),
  projectId: z.optional(resourceId),
});
const ownerFacts = z.array(z.string()).check(
  z.overwrite((values) =>
    values.map((value) => value.replace(/\s+/gu, " ").trim()).filter(Boolean),
  ),
  z.maxLength(8),
  z.refine((values) =>
    values.every(
      (value) =>
        value.length >= 8 && value.length <= 240 && !value.includes("\0"),
    ),
  ),
);

function disabled<const T extends readonly string[]>(
  options: T,
  minimum: number,
) {
  return z.pipe(
    z
      .array(z.string())
      .check(
        z.overwrite((values) => options.filter((key) => values.includes(key))),
      ),
    z.array(z.enum(options)).check(z.maxLength(options.length - minimum)),
  );
}

export const setupEdit = z.strictObject({
  company: z.optional(item(160)),
  description: z.optional(bounded(1000)),
  country: z.optional(item(2)),
  language: z.optional(item(3)),
  launchDate: z.optional(
    z.nullable(
      z.iso
        .date()
        .check(z.refine((v) => v <= new Date().toISOString().slice(0, 10))),
    ),
  ),
  review: z.optional(z.boolean()),
  houseRules: z.optional(bounded(2000)),
  ownerFacts: z.optional(ownerFacts),
  disabledTypes: z.optional(disabled(articleTypes, 2)),
  disabledBlocks: z.optional(disabled(articleBlocks, 0)),
});
export type SetupSummary = {
  workspaceId: string;
  projectId: string;
  url: string;
  name: string;
  active: boolean;
};
export type SetupLaunch = {
  id: string;
  status: "queued" | "running" | "waiting" | "complete" | "failed";
  stage:
    | "website"
    | "profile"
    | "repository"
    | "research"
    | "writing"
    | "publishing"
    | "live";
  error: string | null;
};
export type SetupStep =
  "website" | "github" | "google" | "providers" | "activate";
export type RepositoryReview = {
  inspection?: RepositoryInspection;
  verdict: "match" | "unknown" | "mismatch" | "failed";
  named: number;
  found: number;
  matches: number;
  previous: string | null;
};
export type SetupState = SetupSummary & {
  qualification: Qualification | null;
  inspection: "pending" | "failed" | "complete" | "missing";
  step: SetupStep;
  verified: boolean;
  preferences: SetupPreferences;
  age: {
    registeredAt: string | null;
    archivedAt: string | null;
    launchedAt: string | null;
    source: "owner" | "archive" | "search" | "site" | null;
    atLeast: boolean;
  };
  repository: SetupRepository | null;
  github:
    | "missing"
    | "disabled"
    | "queued"
    | "checking"
    | "mismatch"
    | SetupGithubStatus;
  reconnect: string | null;
  repositoryReview: RepositoryReview | null;
  google:
    "missing" | "connected" | "ready" | "revoked" | "mismatch" | "unknown";
  providers: { model: boolean; research: boolean };
  inventory: "missing" | "scanning" | "profile" | "ready" | "failed";
  revision: string;
  canActivate: boolean;
  launch: SetupLaunch | null;
};

export function setupProperty(address: string, property: GoogleProperty) {
  if (property.service !== "search") return false;
  const root = new URL(address);
  const folder = root.pathname.replace(/\/$/, "");
  if (folder) return property.id === root.origin + folder + "/";
  if (googleMatch(address, property)) return true;
  if (property.id.startsWith("sc-domain:")) return false;
  root.hostname = root.hostname.startsWith("www.")
    ? root.hostname.slice(4)
    : "www." + root.hostname;
  return googleMatch(root.href, property);
}
export function websiteIdentity(address: string) {
  const u = normalizeWebsite(address);
  if (!u) return null;
  return u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/$/, "");
}
