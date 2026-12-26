import { z } from "zod/mini";
import { item, bounded } from "./text";
import { resourceId } from "./workspaces";

export const articleSubmission = z.strictObject({
  suggestion_id: z.optional(resourceId),
  title: item(300),
  slug: item(200),
  primary_keyword: item(200),
  meta_description: z.optional(bounded(600)),
  markdown: item(200000),
  faq: z.optional(
    z
      .array(z.strictObject({ question: item(500), answer: item(4000) }))
      .check(z.maxLength(40)),
  ),
  sources: z.optional(
    z
      .array(
        z.strictObject({ url: item(2048), title: z.optional(bounded(300)) }),
      )
      .check(z.maxLength(60)),
  ),
  cover_brief: z.optional(bounded(500)),
});
export type ArticleSubmission = z.infer<typeof articleSubmission>;
