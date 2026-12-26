import { z } from "zod/mini";
import { memberId } from "./workspaces";
import { item } from "./text";

const githubId = z.int().check(z.positive());
const login = z.string().check(z.regex(/^[a-zA-Z0-9_-]{1,60}$/));

export const setupRepositoryOption = z.strictObject({
  installationId: githubId,
  repositoryId: githubId,
  fullName: z.string().check(
    z.regex(/^[a-zA-Z0-9_-]{1,60}\/[a-zA-Z0-9._-]{1,100}$/),
    z.refine((name) => !/\/\.{1,2}$/.test(name)),
  ),
});
export const setupRepository = z.strictObject({
  ...setupRepositoryOption.shape,
  branch: item(255),
  sha: z.string().check(z.regex(/^[a-f0-9]{40}$/)),
  login,
  ownerId: memberId,
  githubUserId: githubId,
  canPublish: z.boolean(),
});
export const setupGithubChoices = z.strictObject({
  login: z.nullable(login),
  options: z.array(setupRepositoryOption),
});
export const setupGithubStatus = z.enum([
  "ready",
  "read_only",
  "changed",
  "revoked",
  "unknown",
]);
export type SetupRepositoryOption = z.infer<typeof setupRepositoryOption>;
export type SetupRepository = z.infer<typeof setupRepository>;
export type SetupGithubChoices = z.infer<typeof setupGithubChoices>;
export type SetupGithubStatus = z.infer<typeof setupGithubStatus>;
