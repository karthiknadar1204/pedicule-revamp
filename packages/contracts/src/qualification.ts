import { z } from "zod/mini";
import { normalizeWebsite } from "./sites";
import { item } from "./text";

const address = item(2048).check(z.refine((url) => !!normalizeWebsite(url)));

export const qualificationInput = z.strictObject({
  url: address,
  confirmGithub: z.optional(z.boolean()),
});

export const qualification = z.strictObject({
  url: address,
  checkedAt: z.iso.datetime(),
  verdict: z.enum([
    "ready",
    "unknown",
    "unsupported",
    "missing",
    "moved",
    "blocked",
    "folder",
  ]),
  destination: z.nullable(address),
  platform: item(60),
  host: z.nullable(item(60)),
  framework: z.nullable(item(60)),
  signals: z.array(item(100)).check(z.maxLength(8)),
  confidence: z.enum(["high", "medium", "low"]),
  hasBlog: z.boolean(),
  company: z.nullable(item(160)),
  country: z.nullable(z.string().check(z.regex(/^[A-Z]{2}$/))),
  language: z.nullable(z.string().check(z.regex(/^[a-z]{2,3}$/))),
  confirmed: z.boolean(),
  canContinue: z.boolean(),
});

export type Qualification = z.infer<typeof qualification>;
