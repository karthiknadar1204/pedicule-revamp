import {
  topicTerms,
  canonicalPage,
  sourceDomain,
  type ResearchPage,
  type ResearchTarget,
} from "@repo/contracts";
import { type researchRunner, type ResearchJob } from "@repo/db";
import { assembleResearch } from "./research-evidence";
import { readResearchPage } from "./website";
import { safe } from "./website/understand";

export type ResearchRunner = ReturnType<typeof researchRunner>;

export function researchTargets({ brief, site, citations }: ResearchJob) {
  const { topic, internalLinks } = brief;
  const domain = sourceDomain(new URL(site).hostname);
  const terms = new Set(topicTerms(topic.title));
  const seen = new Set<string>();
  function select(target: ResearchTarget) {
    const url = canonicalPage(target.url);
    if (!url || url.length > 2048) return [];
    const page = new URL(url);
    const host = sourceDomain(page.hostname);
    if (page.port || (host === domain) !== (target.kind === "owned")) return [];
    const key = host + page.pathname.replace(/\/$/, "") + page.search;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ ...target, url, title: safe(target.title, 240) ?? host }];
  }
  const owned = [...topic.pages, ...internalLinks, { url: site, title: domain }]
    .flatMap(({ title, url }) =>
      select({ title, url, kind: "owned", position: null }),
    )
    .slice(0, 2);

  const ranked = topic.sources.flatMap((s) => select({ ...s, kind: "search" }));
  const cited = citations.flatMap((s) =>
    select({ ...s, kind: "citation", position: null }),
  );
  const external = [...ranked, ...cited]
    .map((source, i) => {
      const url = new URL(source.url);
      const words = new Set(topicTerms(source.title + " " + url.pathname));
      const overlap = [...words].filter((t) => terms.has(t)).length;
      const score =
        overlap * 2 +
        (source.kind === "search" ? 2 : 0) +
        (url.pathname === "/" ? 0 : 1);
      return { source, host: sourceDomain(url.hostname), score, i };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const domains = new Set<string>();
  const distinct = external.filter(({ host }) => {
    if (domains.has(host)) return false;
    domains.add(host);
    return true;
  });
  return [...owned, ...distinct.slice(0, 8).map((row) => row.source)];
}

export async function processResearch(runner: ResearchRunner, id: string) {
  const job = await runner.claim(id);
  if (!job) return;
  const pages: ResearchPage[] = [];
  let receipt: ResearchPage | null = null;
  let external = 0;
  const assemble = () =>
    assembleResearch(job.brief, pages, new Date(), job.brands);
  for (const target of researchTargets(job)) {
    if (external >= 4 && assemble().status === "ready") break;
    const current = await runner.step(job, target.url, receipt);
    if (!current) return;
    const page = current.page
      ? { ...current.page, kind: target.kind, position: target.position }
      : await readResearchPage(
          target,
          target.kind === "owned" ? job.exclusions : [],
        );
    receipt = current.page ? null : page;
    pages.push(page);
    if (!page.error && page.kind !== "owned") external++;
  }
  if (receipt && !(await runner.step(job, null, receipt))) return;
  await runner.finish(job, assemble());
}
