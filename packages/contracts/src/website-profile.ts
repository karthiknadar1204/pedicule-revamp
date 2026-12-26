import { z } from "zod/mini";
import { safeUrl } from "./receipt-values";
import { bounded, item } from "./text";

const points = { count: 12, length: 240 } as const;
export const websiteProfileLimits = {
  name: 80,
  tagline: 60,
  short: 160,
  long: 600,
  audience: 200,
  language: 10,
  writingStyle: 400,
  categories: { count: 6, length: 40 },
  tags: { count: 10, length: 40 },
  problems: points,
  offerings: points,
  differentiators: points,
  claims: { count: 18, length: 600 },
} as const;

export const offeringKinds = ["product", "service", "tool", "plan"] as const;
export const profileEvidence = {
  offerings: { kind: "offering", max: 10 },
  audience: { kind: "audience", max: 1 },
  problems: { kind: "problem", max: 3 },
  writingStyle: { kind: "writingStyle", max: 1 },
  differentiators: { kind: "differentiator", max: 3 },
} as const;
export const secondaryKinds = [
  "feature",
  "pricing",
  "limitation",
  "workflow",
  "action",
] as const;
export const websiteClaimKind = z.enum([
  ...Object.values(profileEvidence).map((field) => field.kind),
  ...secondaryKinds,
]);
const limits = websiteProfileLimits;
const list = ({ count, length }: { count: number; length: number }) =>
  z.array(item(length)).check(z.maxLength(count));

export const websiteProfile = z.strictObject({
  name: item(limits.name),
  tagline: bounded(limits.tagline),
  short: item(limits.short),
  long: bounded(limits.long),
  categories: list(limits.categories).check(z.minLength(1)),
  tags: list(limits.tags),
  audience: bounded(limits.audience),
  language: bounded(limits.language),
  writingStyle: bounded(limits.writingStyle),
  problems: list(limits.problems),
  offerings: list(limits.offerings),
  differentiators: list(limits.differentiators),
  claims: z
    .array(
      z.strictObject({
        url: item(2048).check(z.refine(safeUrl)),
        quote: item(limits.claims.length).check(z.minLength(6)),
        kind: z.optional(websiteClaimKind),
        value: z.optional(item(limits.writingStyle)),
      }),
    )
    .check(z.maxLength(limits.claims.count)),
});
export type WebsiteProfile = z.infer<typeof websiteProfile>;
