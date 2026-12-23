import {
  ownsSourcePage,
  sourceDomain,
  verifyArticle,
  type ResearchTarget,
} from "@repo/contracts";
import type { editorialRunner } from "@repo/db";
import { readResearchPage } from "./website";
import { retryableRead } from "./website/research";

export type EditorialRunner = ReturnType<typeof editorialRunner>;
type Job = NonNullable<Awaited<ReturnType<EditorialRunner["claim"]>>>;

function canonicalUrl({ task, site, draft }: Job) {
  const { brief } = task;
  if (brief.topic.action !== "create") return brief.destination ?? "";
  const guide = brief.recentGuides[0];
  const path = guide
    ? new URL(guide.url).pathname.replace(/[^/]+\/?$/, "")
    : "/blog/";
  return new URL(path + draft.article.slug, site).href;
}

export async function checkDraft(job: Job) {
  const { task, draft, site, exclusions, others, pages } = job;
  const { brief } = task;
  const { research } = brief;
  const canonical = canonicalUrl(job);
  const article = structuredClone(draft.article);
  const blocked = (reason: string) => ({
    canonical,
    article: draft.article,
    passes: [[reason]],
  });
  const domains = new Set([sourceDomain(new URL(site).hostname)]);
  if (!research || !ownsSourcePage(canonical, domains, exclusions))
    return blocked(
      "Check the destination against the verified website and its exclusions.",
    );
  const targets = new Map<string, ResearchTarget>();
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
    if (research.createdAt !== draft.researchAt) {
      section.factIds = section.factIds.map((id) => {
        const original = draft.sources[id - 1];
        return (
          research.facts.findIndex((f) => {
            const page = research.sources.find((p) => p.url === f.url);
            return (
              original?.quote === f.quote &&
              original.url === (page?.finalUrl ?? f.url)
            );
          }) + 1
        );
      });
      if (section.factIds.includes(0))
        return blocked(
          "The research changed. Replace missing evidence in the editor.",
        );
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
    const results = await Promise.all(
      pending.splice(0, 3).map(async (target) => {
        const owned = target.kind === "owned";
        if (owned && !ownsSourcePage(target.url, domains, exclusions))
          return target.url;
        const read = () => readResearchPage(target, owned ? exclusions : []);
        let current = await read();
        if (current.error && retryableRead(current.error))
          current = await read();
        if (current.error && !/HTTP (?:404|410)\./.test(current.error)) {
          unavailable.push(
            new URL(target.url).hostname + " · " + current.error,
          );
          return null;
        }
        const expected =
          research.sources.find((s) => s.url === target.url)?.finalUrl ??
          target.url;
        if (current.error || current.finalUrl !== expected) return target.url;
        for (const quote of quotes.get(target.url) ?? [])
          if (!current.text.includes(quote)) return target.url;
        return null;
      }),
    );
    for (const url of results) if (url) invalidUrls.push(url);
  }
  if (unavailable.length)
    return blocked(
      "Recheck when the sources are accessible. " +
        [...new Set(unavailable)].sort().join(" "),
    );
  const result = verifyArticle({
    task,
    article,
    others,
    pages,
    canonical,
    invalidUrls,
  });
  if (
    research.createdAt !== draft.researchAt &&
    article.sections.some((s, i) =>
      s.factIds.some((f, j) => f !== draft.article.sections[i]?.factIds[j]),
    )
  ) {
    const note = "Update the source numbers to match the refreshed research.";
    if (result.passes.length === 1) result.passes.unshift([note]);
    else result.passes[0]?.unshift(note);
  }
  return { canonical, ...result };
}

export async function processEditorial(runner: EditorialRunner, id: string) {
  const job = await runner.claim(id);
  if (!job) return;
  const result = await checkDraft(job);
  await runner.finish(job, result.canonical, result);
}
