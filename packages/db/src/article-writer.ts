import type { ArticleDraft, ArticlePlan, EvidenceSheet } from "@repo/contracts";
import {
  ArticlePark,
  type ArticleInput,
  type ArticleRuntime,
} from "./article-runtime";
import { illustrateArticle } from "./article-writer-art";
import { articleRequest, formatArticle } from "./article-writer-text";
import { submittedBody } from "./article-writer-intake";
import {
  outlineSupport,
  planArticle as reviewPlan,
} from "./article-writer-plan";
export { outlineSignature } from "./article-writer-plan";

export async function planArticle(
  input: ArticleInput,
  sheet: EvidenceSheet,
  runtime: ArticleRuntime,
) {
  if (input.submission) submittedBody(input.submission, sheet);
  return reviewPlan(input, sheet, runtime);
}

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
  const { issues, unsupported } = outlineSupport(plan, sheet);
  if (unsupported) throw new ArticlePark(issues.join(" "));
  const text = input.submission
    ? submittedBody(input.submission, sheet)
    : ((
        await runtime.model(
          "draft",
          "writer",
          articleRequest(input, sheet, plan),
        )
      ).text ?? "");
  const draft = formatArticle(text, input, sheet, plan);
  const art = await illustrateArticle(input, sheet, plan, draft, runtime);
  if (art.cover?.kind === "fallback")
    draft.warnings.push(
      "The illustration was unavailable. A title card is shown.",
    );
  return { ...draft, ...art };
}
