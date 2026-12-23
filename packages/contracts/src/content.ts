import { z } from "zod/mini";
import { repositoryReport } from "./repository";
import { item } from "./text";

const githubId = z.int().check(z.positive());
export const repositorySelection = z.strictObject({
  installationId: githubId,
  repositoryId: githubId,
});
export const repositoryOption = z.strictObject({
  ...repositorySelection.shape,
  fullName: z
    .string()
    .check(z.regex(/^[a-z\d-]+\/[a-z\d_.-]+$/i), z.maxLength(180)),
});
export const connectedRepository = z.strictObject({
  ...repositoryOption.shape,
  branch: item(255),
  sha: z.string().check(z.regex(/^[0-9a-f]{40}$/)),
  report: repositoryReport,
});
const status = z.enum([
  "idle",
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
]);
export const contentSetup = z.strictObject({
  url: z.nullable(z.string()),
  verified: z.boolean(),
  reviewed: z.boolean(),
  discovered: z.boolean(),
  crawl: status,
  pages: z.int().check(z.nonnegative()),
  google: z.boolean(),
  configured: z.boolean(),
  options: z.array(repositoryOption),
  repository: z.nullable(connectedRepository),
  launch: status,
  manage: z.boolean(),
});
export type RepositoryOption = z.infer<typeof repositoryOption>;
export type ConnectedRepository = z.infer<typeof connectedRepository>;
export type ContentSetup = z.infer<typeof contentSetup>;
