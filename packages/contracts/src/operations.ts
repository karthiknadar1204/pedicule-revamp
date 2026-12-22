import { z } from "zod/mini";

const count = z.int().check(z.nonnegative());
export const operationWindow = z.enum(["7", "30", "90"]);
export const operations = z.object({
  accounts: count,
  workspaces: count,
  activeProjects: count,
  projects: count,
  reviewed: count,
  published: count,
  measured: count,
  returning: count,
  scheduled: count,
  keyed: count,
  providers: z.array(
    z.object({
      supplier: z.string(),
      total: count,
      completed: count,
      failed: count,
      canceled: count,
      pending: count,
      costMicros: count,
    }),
  ),
  recent: z.array(
    z.object({
      reference: z.string(),
      project: z.string(),
      createdAt: z.string(),
      finishedAt: z.nullable(z.string()),
      purpose: z.string(),
      status: z.string(),
      outcome: z.nullable(z.string()),
      model: z.nullable(z.string()),
      supplier: z.string(),
      funding: z.string(),
      costMicros: z.nullable(count),
    }),
  ),
  daily: z.array(
    z.object({
      day: z.iso.date(),
      accounts: count,
      checks: count,
      answers: count,
      projects: count,
    }),
  ),
});
export type Operations = z.infer<typeof operations>;
