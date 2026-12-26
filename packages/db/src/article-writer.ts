import type { ArticleDraft, ArticlePlan, EvidenceSheet } from "@repo/contracts";
import {
  ArticlePark,
  type ArticleInput,
  type ArticleRuntime,
} from "./article-runtime";
import { illustrateArticle } from "./article-writer-art";
import { articleRequest, formatArticle } from "./article-writer-text";
import { outlineSupport } from "./article-writer-plan";
export { planArticle, outlineSignature } from "./article-writer-plan";

export async function writeArticle(
  input: ArticleInput,
  sheet: EvidenceSheet,
  plan: ArticlePlan,
  runtime: ArticleRuntime,
): Promise<ArticleDraft> {
  if (
    plan.targetUrl !== input.target ||
    plan.mode !== (input.target ? "edit" : "new")
  )
    throw new ArticlePark(
      "Replan this article for the selected destination before writing.",
    );
  const { issues } = outlineSupport(plan, sheet);
  if (issues.length) throw new ArticlePark(issues.join(" "));
  const response = await runtime.model(
    "draft",
    "writer",
    articleRequest(input, sheet, plan),
  );
  const draft = formatArticle(response.text ?? "", input, sheet, plan);
  const art = await illustrateArticle(input, sheet, plan, draft, runtime);
  if (art.cover?.kind === "fallback")
    draft.warnings.push(
      "The illustration was unavailable. A title card is shown.",
    );
  return { ...draft, ...art };
}
