import { z } from "zod/mini";
import { bounded } from "./text";
import { resourceId } from "./workspaces";

export const activityCategory = z.enum([
  "workspace",
  "questions",
  "checks",
  "approvals",
  "competitors",
  "claims",
  "schedules",
]);
const day = z.iso.date().check(z.refine((value) => !value.startsWith("0000-")));
export const activitySearch = z
  .strictObject({
    q: z.optional(bounded(160)),
    projectId: z.optional(resourceId),
    category: z.optional(activityCategory),
    from: z.optional(day),
    to: z.optional(day),
    page: z.optional(z.string().check(z.regex(/^[1-9][0-9]{0,5}$/))),
  })
  .check(z.refine(({ from, to }) => !from || !to || from <= to));

export const activityPage = z.object({
  records: z.array(
    z.object({
      id: z.string(),
      projectId: z.nullable(resourceId),
      projectName: z.nullable(z.string()),
      category: activityCategory,
      actorName: z.string(),
      label: z.string(),
      createdAt: z.iso.datetime(),
    }),
  ),
  hasMore: z.boolean(),
});
export type ActivitySearch = z.infer<typeof activitySearch>;
