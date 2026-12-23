import {
  insideWebsite,
  ownsSourcePage,
  sourceDomain,
  verifyArticle,
  planArticle,
  type ArticleBody,
  type EditorialEvidence,
  type ResearchTarget,
} from "@repo/contracts";
import type { editorialRunner } from "@repo/db";
import { z } from "zod";
import { readResearchPage } from "./website";
import { retryableRead } from "./website/research";
import type { IntelligenceFor, Intelligence } from "./intelligence";
import { judgeArticle, repairArticle } from "./editorial-judge";

export type EditorialRunner = ReturnType<typeof editorialRunner>;
type Job = NonNullable<Awaited<ReturnType<EditorialRunner["claim"]>>>;
type Decision = {
  canonical: string;
  article: ArticleBody;
  passes: string[][];
  evidence?: EditorialEvidence;
};
function canonicalUrl({ task, site, draft }: Job, ai: Intelligence | null) {
  if (task.brief.topic.action !== "create") return task.brief.destination ?? "";
  const schema = z.object({ publishing: z.object({ pattern: z.string() }) });
  const profile = schema.safeParse(ai?.profile);
  if (!profile.success || !profile.data.publishing.pattern.includes("{slug}"))
    return "";
  return new URL(
    profile.data.publishing.pattern.replace("{slug}", draft.article.slug),
    site,
  ).href;
}
function alignSources(job: Job) {
  const article = structuredClone(job.draft.article);
  const research = job.task.brief.research!;
  if (research.createdAt === job.draft.researchAt) return article;
  for (const section of article.sections) {
    section.factIds = section.factIds
      .map((id) => {
        const original = job.draft.sources[id - 1];
        return (
          research.facts.findIndex((f) => {
            const page = research.sources.find((p) => p.url === f.url);
            return (
              original?.quote === f.quote &&
              original.url === (page?.finalUrl ?? f.url)
            );
          }) + 1
        );
      })
      .filter(Boolean);
  }
  return article;
}
async function verifySources(
  { task, site, exclusions }: Job,
  article: ArticleBody,
  checked: Map<string, string>,
) {
  const { brief } = task;
  const research = brief.research!;
  const targets = new Map<string, ResearchTarget>();
  const domains = new Set([sourceDomain(new URL(site).hostname)]);
  const owned = (url: string) =>
    insideWebsite(site, url) && ownsSourcePage(url, domains, exclusions);
  function internal(url: string, title: string) {
    targets.set(url, { url, title, kind: "owned", position: null });
  }
  if (brief.destination) internal(brief.destination, article.title);
  const quotes = new Map<string, Set<string>>();
  for (const section of article.sections) {
    for (const id of section.linkIds) {
      const link = brief.internalLinks[id - 1];
      if (link) internal(link.url, link.title);
    }
    for (const id of section.factIds) {
      const fact = research.facts[id - 1];
      if (!fact) continue;
      const source = research.sources.find((s) => s.url === fact.url);
      if (!source) continue;
      targets.set(fact.url, source);
      const cited = quotes.get(fact.url) ?? new Set<string>();
      cited.add(fact.quote);
      quotes.set(fact.url, cited);
    }
  }
  const invalidUrls: string[] = [];
  const unavailable: string[] = [];
  const pending = [...targets.values()];
  while (pending.length) {
    await Promise.all(
      pending.splice(0, 3).map(async (target) => {
        const internal = target.kind === "owned";
        if (internal && !owned(target.url)) {
          invalidUrls.push(target.url);
          return;
        }
        if (!checked.has(target.url)) {
          const read = () =>
            readResearchPage(
              target,
              internal ? exclusions : [],
              internal ? site : undefined,
            );
          let current = await read();
          if (current.error && retryableRead(current.error))
            current = await read();
          if (
            internal &&
            current.error &&
            !/HTTP (?:404|410)\./.test(current.error)
          ) {
            unavailable.push(
              new URL(target.url).hostname + " · " + current.error,
            );
            return;
          }
          const expected =
            research.sources.find((s) => s.url === target.url)?.finalUrl ??
            target.url;
          if (current.error || current.finalUrl !== expected) {
            invalidUrls.push(target.url);
            return;
          }
          checked.set(target.url, current.text);
        }
        const text = checked.get(target.url)!;
        if ([...(quotes.get(target.url) ?? [])].some((q) => !text.includes(q)))
          invalidUrls.push(target.url);
      }),
    );
  }
  const passage = research.details?.plan?.passage;
  if (passage && brief.destination) {
    const current = checked.get(brief.destination);
    if (!current || current.split(passage).length !== 2)
      unavailable.push(
        "The selected passage changed or is ambiguous. Refresh the page research.",
      );
  }
  return { invalidUrls, unavailable };
}

export async function checkDraft(
  job: Job,
  ai: Intelligence | null,
): Promise<Decision> {
  const { task, draft, site, exclusions, others, pages } = job;
  const { brief } = task;
  const canonical = canonicalUrl(job, ai);
  const blocked = (reason: string) => ({
    canonical,
    article: draft.article,
    passes: [[reason]],
  });
  if (!ai)
    return blocked(
      "Run AI analysis from the content queue to verify this draft against its sources.",
    );
  if (
    !insideWebsite(site, canonical) ||
    !ownsSourcePage(
      canonical,
      new Set([sourceDomain(new URL(site).hostname)]),
      exclusions,
    )
  )
    return blocked(
      "Confirm the article route against the connected repository and website.",
    );
  const currentPlan = planArticle(brief);
  if (!currentPlan || !currentPlan.strategy)
    return blocked("Refresh research and complete an independent plan review.");
  const context = { ...task, plan: currentPlan };
  let article = alignSources(job);
  const changed = brief.research!.createdAt !== draft.researchAt;
  const checked = new Map<string, string>();
  const passes: string[][] = [];
  const failedSources = new Set<string>();
  let evidence: EditorialEvidence | undefined;
  let originalEvidence: EditorialEvidence | undefined;
  for (let i = 0; i < 3; i++) {
    const { invalidUrls, unavailable } = await verifySources(
      job,
      article,
      checked,
    );
    if (unavailable.length) return blocked([...new Set(unavailable)].join(" "));
    for (const url of invalidUrls) {
      const source = brief.research!.sources.find((s) => s.url === url);
      failedSources.add(source?.finalUrl ?? url);
    }
    const technical = verifyArticle({
      task: context,
      article,
      others,
      pages,
      canonical,
      invalidUrls,
      semantic: true,
    }).passes[0]!;
    if (invalidUrls.length) {
      const removed = brief.research!.facts.flatMap((f, i) =>
        invalidUrls.includes(f.url) ? [i + 1] : [],
      );
      if (removed.length)
        technical.push(
          "Replace inaccessible or changed source IDs: " + removed.join(", "),
        );
    }
    try {
      evidence = await judgeArticle(ai, context, article);
    } catch (error) {
      if (
        !originalEvidence ||
        !(error instanceof Error) ||
        error.message !== "Analysis budget reached."
      )
        throw error;
      passes.push([
        "Analysis budget reached before the repair could be verified.",
      ]);
      break;
    }
    originalEvidence ??= evidence;
    const findings = [...new Set([...technical, ...evidence.findings])];
    if (!i && changed) {
      const note = "Update citations to match the new evidence.";
      if (findings.length) findings.unshift(note);
      else passes.push([note]);
    }
    passes.push(findings);
    if (!findings.length || i === 2) break;
    const patch = await repairArticle(
      ai,
      context,
      article,
      findings,
      failedSources,
    ).catch((error) => {
      if (
        error instanceof Error &&
        error.message === "Analysis budget reached."
      ) {
        findings.push("Analysis budget reached before another repair.");
        return null;
      }
      throw error;
    });
    if (!patch) break;
    article = patch;
  }
  if (passes.at(-1)?.length)
    return {
      canonical,
      article: draft.article,
      passes,
      evidence: originalEvidence,
    };
  return { canonical, article, passes, evidence };
}
export async function processEditorial(
  runner: EditorialRunner,
  id: string,
  intelligence?: IntelligenceFor,
) {
  const job = await runner.claim(id);
  if (!job) return;
  let result: Decision;
  try {
    const ai = await intelligence?.(job.task.brief.policy.grantId);
    result = await checkDraft(job, ai ?? null);
  } catch (error) {
    if (error instanceof Error && error.message === "Analysis is pending.")
      return;
    const budget =
      error instanceof Error && error.message === "Analysis budget reached.";
    result = {
      canonical: "",
      article: job.draft.article,
      passes: [
        [
          budget
            ? "Analysis budget reached. Authorize more analysis before rechecking."
            : "Verification did not finish. Check the analysis requests and recheck this draft.",
        ],
      ],
    };
  }
  await runner.finish(job, result.canonical, result);
}
