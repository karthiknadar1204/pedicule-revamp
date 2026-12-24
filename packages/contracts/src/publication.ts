import { z } from "zod/mini";

const sha = z.string().check(z.regex(/^[a-f0-9]{40}$/i));
const mode = z.enum(["off", "preview", "pull_request"]);
const pullRequest = z
  .string()
  .check(z.regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/i));
const messages = z.optional(z.array(z.string()));

export const nativePageRequest = z
  .strictObject({
    sha,
    mode,
    automatic: z.boolean(),
  })
  .check(z.refine((input) => input.automatic || input.mode !== "off"));

export const nativePageReport = z.object({
  stage: z.optional(z.string()),
  sandbox: z.optional(z.enum(["docker", "agent37"])),
  summary: z.optional(z.string()),
  design: messages,
  files: messages,
  path: z.optional(z.string()),
  checks: messages,
  calls: z.optional(
    z.array(z.object({ supplier: z.string(), model: z.string() })),
  ),
  usage: z.optional(z.object({ input: z.number(), output: z.number() })),
  error: z.optional(z.string()),
  pr: z.optional(pullRequest),
  setupPr: z.optional(pullRequest),
});

export const nativePageState = z.object({
  owner: z.boolean(),
  sha,
  repository: z.string(),
  publish: z.boolean(),
  mode,
  status: z.nullish(
    z.enum(["queued", "building", "publishing", "preview", "opened", "failed"]),
  ),
  images: z.optional(z.boolean()),
  report: z.optional(nativePageReport),
});

export type NativePageRequest = z.infer<typeof nativePageRequest>;
export type NativePageReport = z.infer<typeof nativePageReport>;
export type NativePageState = z.infer<typeof nativePageState>;
