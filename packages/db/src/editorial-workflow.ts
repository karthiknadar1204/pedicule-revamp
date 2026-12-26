import { liveEvidence } from "./editorial-live";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import type { EditorialReport } from "@repo/contracts";
import { articleRuns as runs, type ArticleRun } from "./article-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { required, type Tx } from "./tenant";
import { researchSite } from "./research-site";
import { type ArticleRuntime } from "./article-runtime";
import {
  editorialChecks,
  editorialScore,
  editorialSignature,
  synchronizeArticle,
} from "./editorial-checks";
import { editorialJudge, editorialRepair } from "./editorial-judge";
import { snapshot } from "./editorial-service";
import type { EditorialContext } from "./editorial-context";

const patchLimit = 2;
const passLimit = 8;

export async function reviewContext(
  tx: Tx,
  scope: ProviderScope,
  run: ArticleRun,
): Promise<EditorialContext> {
  const progress = required(run.context.verification);
  const { input } = run;
  const inventory = await tx
    .select({
      keyword: sql<string>`${runs.input}->>'keyword'`,
      title: sql<string>`${runs.plan}->>'title'`,
      slug: sql<string>`${runs.plan}->>'slug'`,
      markdown: sql<
        string | null
      >`case when row_number() over (order by ${runs.createdAt} desc, ${runs.id} desc) <= 8 then ${runs.draft}->>'markdown' end`,
    })
    .from(runs)
    .where(
      and(
        matches(scope, runs),
        ne(runs.ideaId, run.ideaId),
        eq(runs.status, "completed"),
        sql`${runs.input}#>>'{profile,url}'=${input.profile.url} and (${runs.editorial}->>'state') is distinct from 'discarded'`,
      ),
    )
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(1000);
  const corpus = inventory.flatMap((i) =>
    i.markdown ? [{ ...i, markdown: i.markdown }] : [],
  );

  const { rows } = await tx.execute<{ signature: string[] }>(
    sql`select * from pedicule.article_signatures(${scope.workspaceId},${scope.projectId},${input.keyword},${input.market.country},${input.market.language})`,
  );
  const { prefs, current } = await researchSite(tx, scope);
  const reviewInput = {
    ...input,
    pages: current?.snapshot?.pages ?? input.pages,
    prior: inventory.map(({ title, keyword, slug }) => ({
      title,
      keyword,
      slug,
      headings: [],
    })),
    instructions: prefs?.houseRules ?? input.instructions,
    ownerFacts: prefs?.ownerFacts ?? input.ownerFacts,
    disabledBlocks: prefs?.disabledBlocks ?? input.disabledBlocks,
    disabledArchetypes: prefs?.disabledTypes ?? input.disabledArchetypes,
    crossSite: rows.map((r) => r.signature),
  };
  const evidence = required(run.evidence);
  const cacheKey = "review-" + progress.start;
  return {
    input: reviewInput,
    corpus,
    plan: required(run.plan),
    draft: required(run.draft),
    evidence: {
      ...evidence,
      site: { ...evidence.site, ownerFacts: reviewInput.ownerFacts },
    },
    key: cacheKey + "-" + progress.passes,
    cacheKey,
    round: progress.patches,
  };
}

export async function reviewPass(
  run: ArticleRun,
  ctx: EditorialContext,
  runtime: ArticleRuntime,
) {
  const progress = { ...required(run.context.verification) };
  const history = structuredClone(required(run.editorial));
  const revision = required(history.revisions.at(-1));
  const initial = editorialChecks(ctx);
  let normalized = { ...ctx, plan: initial.plan, draft: initial.draft };
  const numeric = initial.issues.filter(
    (i) => i.code === "unsupported_number" && i.severity === "block",
  );
  const preflight = !progress.numeric && numeric.length > 0;
  if (progress.numeric && numeric.length) {
    const trimmed = await editorialRepair(
      normalized,
      runtime,
      numeric,
      "fallback",
    );
    normalized = {
      ...normalized,
      draft: synchronizeArticle({ ...normalized, draft: trimmed.draft }),
    };
    initial.fixes.push(...trimmed.fixes);
  }
  const judged = preflight ? null : await editorialJudge(normalized, runtime);
  const corrected = judged
    ? editorialChecks({ ...normalized, draft: judged.draft })
    : initial;
  const reviewed = { ...ctx, plan: corrected.plan, draft: corrected.draft };
  const issues = preflight
    ? initial.issues
    : [
        ...corrected.issues,
        ...required(judged).issues,
        ...(await liveEvidence(reviewed, runtime, required(judged).claims)),
      ];
  const blocking = issues.filter((i) => i.severity === "block");
  const report: EditorialReport = {
    at: new Date().toISOString(),
    issues,
    score: editorialScore(issues),
    claims: judged?.claims ?? [],
    scores: judged?.scores ?? {},
    fixes: [
      ...new Set([
        ...initial.fixes,
        ...(judged?.fixes ?? []),
        ...corrected.fixes,
      ]),
    ],
  };
  let next = reviewed;
  progress.passes++;
  let retry = false;
  if (blocking.length && progress.passes < passLimit) {
    const mode = preflight
      ? "numeric"
      : progress.patches < patchLimit
        ? "patch"
        : "fallback";
    const repaired = await editorialRepair(
      reviewed,
      runtime,
      preflight ? numeric : blocking,
      mode,
    );
    const patch = { ...reviewed, draft: repaired.draft, plan: repaired.plan };
    next = { ...patch, draft: synchronizeArticle(patch) };
    report.fixes.push(...repaired.fixes);
    if (
      mode === "patch" &&
      (repaired.usedPatch || next.draft.markdown === reviewed.draft.markdown)
    )
      progress.patches++;
    if (mode === "numeric") progress.numeric = true;
    retry =
      mode !== "fallback" || next.draft.markdown !== reviewed.draft.markdown;
  }
  const changed =
    revision.markdown !== next.draft.markdown ||
    revision.title !== next.plan.title ||
    revision.description !== next.plan.description ||
    (revision.slug && revision.slug !== next.plan.slug);
  if (changed) {
    const record = snapshot(
      next.plan,
      next.draft,
      "repair",
      revision.revision + 1,
      new Date(),
    );
    if (retry) revision.report = report;
    else record.report = report;
    history.revisions.push(record);
  } else revision.report = report;
  if (!retry) history.state = blocking.length ? "blocked" : "ready";
  return {
    plan: next.plan,
    draft: next.draft,
    editorial: history,
    signature: editorialSignature(next.plan, next.draft, ctx.input.keyword),
    context: { ...run.context, verification: progress },
    step: retry
      ? "Rechecking editorial repairs"
      : blocking.length
        ? "Needs revision"
        : "Ready for review",
    reason:
      !retry && blocking.length
        ? [...new Set(blocking.map((i) => i.message))].join(" ").slice(0, 800)
        : null,
  };
}
