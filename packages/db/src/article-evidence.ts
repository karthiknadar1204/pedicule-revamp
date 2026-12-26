import type {
  EvidenceFact,
  EvidencePage,
  EvidenceSheet,
  EvidenceSite,
  EvidenceSource,
  EvidenceUnread,
} from "@repo/contracts";
import {
  ArticlePark,
  ArticleModelError,
  type ArticleInput,
  type ArticleRuntime,
} from "./article-runtime";
import { day } from "./keyword-rules";
import {
  belongsTo,
  competitorCoverage,
  eligibleHost,
  pageKey,
  pageSource,
  prioritizeSubmitted,
  rankSources,
  siteContext,
} from "./article-evidence-sources";
import {
  consolidate,
  extractPage,
  productQuotes,
  rivalHosts,
  type Passage,
} from "./article-evidence-facts";

export function evidenceMinimum(
  input: Pick<ArticleInput, "requireSources" | "minFacts">,
) {
  return input.requireSources
    ? { sources: 2, facts: input.minFacts }
    : { sources: 1, facts: 4 };
}
export function sufficient(
  facts: EvidenceFact[],
  minimum: ReturnType<typeof evidenceMinimum>,
) {
  return (
    facts.length >= minimum.facts &&
    new Set(facts.map((f) => pageKey(f.url))).size >= minimum.sources
  );
}

type ReuseInput = Pick<
  ArticleInput,
  | "keyword"
  | "market"
  | "intent"
  | "profile"
  | "now"
  | "cachedSheet"
  | "requireSources"
  | "minFacts"
>;
export function reusableEvidence(
  input: ReuseInput,
  site: EvidenceSite,
): EvidenceSheet | null {
  const sheet = input.cachedSheet;
  if (
    !sheet ||
    sheet.keyword.toLowerCase().trim() !== input.keyword.toLowerCase().trim() ||
    sheet.sources.length < 2 ||
    sheet.unread.some((row) => row.reason === "extraction-failed")
  )
    return null;
  const age = Date.parse(input.now) - Date.parse(sheet.retrievedAt);
  if (!(age >= 0 && age < 45 * day)) return null;
  const retained = new Map<string, EvidenceSource>();
  for (const source of sheet.sources) {
    const parsed = URL.parse(source.url);
    if (
      !parsed ||
      !eligibleHost(
        parsed.hostname,
        parsed.pathname,
        input.profile.domain,
        input.intent,
      )
    )
      continue;
    const key = pageKey(source.url);
    if (!retained.has(key))
      retained.set(key, { ...source, n: retained.size + 1 });
  }
  const facts = sheet.facts.flatMap((fact) => {
    const source = retained.get(pageKey(fact.url));
    return source ? [{ ...fact, url: source.url }] : [];
  });
  if (!sufficient(facts, evidenceMinimum(input))) return null;
  const sources = [...retained.values()]
    .filter((s) => facts.some((f) => f.url === s.url))
    .map((s, i) => ({ ...s, n: i + 1 }));
  return {
    ...sheet,
    keyword: input.keyword,
    intent: input.intent,
    site,
    sources,
    facts,
    unread: [],
    ...competitorCoverage(sources, input.keyword, input.market.language),
  };
}

type ReadState = {
  next: number;
  waits: number;
  held: Map<number, { attempt: number; issue: EvidenceUnread }>;
  seen: Set<string>;
  unread: EvidenceUnread[];
};
export function redirectAction({
  held,
  waits,
}: Pick<ReadState, "held" | "waits">) {
  if (!held.size) return null;
  const ready = [...held]
    .filter(([, row]) => row.attempt < waits)
    .slice(0, 4)
    .map(([index]) => index);
  if (ready.length) return { urls: ready };
  return waits < 3 ? { wait: waits + 1 } : null;
}
async function readRound(
  input: ArticleInput,
  runtime: ArticleRuntime,
  urls: string[],
  state: ReadState,
  want: number,
) {
  const pages: EvidencePage[] = [];
  const { held } = state;
  const read = async (indexes: number[], attempt: number) => {
    const results = await Promise.all(
      indexes.map((i) =>
        runtime.read(
          "evidence-page-" + i + "-" + attempt,
          urls[i]!,
          input.market.language,
        ),
      ),
    );
    for (const [j, result] of results.entries()) {
      const i = indexes[j]!;
      held.delete(i);
      if (!result.ok) {
        const issue = result.unread;
        if (issue.reason === "redirect" && /google redirector/i.test(issue.why))
          held.set(i, { attempt, issue });
        else state.unread.push(issue);
        continue;
      }
      const page = result.page;
      const parsed = URL.parse(page.url);
      if (
        !parsed ||
        !eligibleHost(
          parsed.hostname,
          parsed.pathname,
          input.profile.domain,
          input.intent,
        )
      ) {
        state.unread.push({
          url: urls[i]!,
          reason: "redirect",
          why: "Resolved to an ineligible source.",
        });
        continue;
      }
      const key = pageKey(page.url);
      if (state.seen.has(key)) {
        state.unread.push({
          url: urls[i]!,
          reason: "redirect",
          why: "Duplicate of a page already read.",
        });
        continue;
      }
      state.seen.add(key);
      pages.push(page);
    }
  };
  while (state.next < urls.length && pages.length < want) {
    const count = Math.min(
      4,
      urls.length - state.next,
      want - pages.length + 1,
    );
    const indexes = Array.from({ length: count }, () => state.next++);
    await read(indexes, 0);
  }
  while (pages.length < want) {
    const action = redirectAction(state);
    if (!action) break;
    if (action.urls) await read(action.urls, state.waits);
    else {
      state.waits = action.wait;
      await runtime.wait("evidence-redirect-" + state.waits, 300_000);
    }
  }
  return pages;
}

export function checkEvidence(
  facts: EvidenceFact[],
  minimum: ReturnType<typeof evidenceMinimum>,
  read: number,
  unread: EvidenceUnread[],
) {
  if (sufficient(facts, minimum)) return;
  const failures = unread.filter((item) => item.reason === "extraction-failed");
  if (failures.length)
    throw new ArticleModelError(
      "Source analysis failed on " +
        failures.length +
        " page(s). Retry before ruling out this topic.",
    );
  const unreadable = read < minimum.sources;
  const count = new Set(facts.map((f) => pageKey(f.url))).size;
  const reasons =
    [...new Set(unread.map((u) => u.reason))].join(", ") ||
    "no eligible results";
  const message = unreadable
    ? "Read " +
      read +
      " of " +
      minimum.sources +
      " required external pages (" +
      reasons +
      ")."
    : "Found " +
      facts.length +
      " independently reviewed facts from " +
      count +
      " supporting page(s). This article needs " +
      minimum.facts +
      " facts from " +
      minimum.sources +
      " external page(s).";
  throw new ArticlePark(message, { unread, unreadable });
}

async function searchEvidence(
  input: ArticleInput,
  runtime: ArticleRuntime,
  site: EvidenceSite,
): Promise<EvidenceSheet> {
  const {
    keyword,
    intent,
    profile,
    market: { language },
  } = input;
  const search = await runtime.search("evidence-serp", keyword);
  if (search.status !== "complete" || !search.results)
    throw new Error(
      "Search results are unavailable. Check the search provider.",
    );
  const { organic, urls: ranked } = rankSources(
    search.results,
    profile.domain,
    intent,
  );
  const urls = input.submission?.sources?.length
    ? prioritizeSubmitted(
        input.submission.sources,
        ranked,
        profile.domain,
        intent,
      )
    : ranked;
  const minimum = evidenceMinimum(input);
  const state: ReadState = {
    next: 0,
    waits: 0,
    held: new Map(),
    seen: new Set(),
    unread: [],
  };
  const pages: EvidencePage[] = [],
    found: Passage[] = [];
  let facts: EvidenceFact[] = [];
  for (
    let round = 0;
    round < 4 && (state.next < urls.length || redirectAction(state));
    round++
  ) {
    const batch = await readRound(
      input,
      runtime,
      urls,
      state,
      round === 0 ? 4 : 2,
    );
    for (const [index, page] of batch.entries()) {
      try {
        const passages = await extractPage(
          "evidence-" + round + "-" + index,
          page,
          input,
          runtime,
          false,
          found,
        );
        pages.push(page);
        found.push(...passages);
      } catch (error) {
        if (!(error instanceof ArticleModelError)) throw error;
        state.unread.push({
          url: page.url,
          reason: "extraction-failed",
          why: error.message.slice(0, 300),
        });
      }
    }
    facts = consolidate(found, language);
    if (sufficient(facts, minimum)) break;
  }
  state.unread.push(...[...state.held.values()].map((row) => row.issue));
  checkEvidence(facts, minimum, pages.length, state.unread);
  const sources = pages
    .filter((page) => facts.some((f) => f.url === page.url))
    .map((page, i) => pageSource(page, language, i + 1));
  return {
    keyword,
    intent,
    site,
    facts,
    sources,
    organic,
    unread: state.unread,
    retrievedAt: input.now,
    grounding: "serp",
    peopleAlsoAsk: search.peopleAlsoAsk ?? [],
    relatedSearches: search.relatedSearches ?? [],
    ...competitorCoverage(sources, keyword, language),
  };
}

export async function collectEvidence(
  input: ArticleInput,
  runtime: ArticleRuntime,
): Promise<EvidenceSheet> {
  const site = siteContext(input);
  if (site.alreadyRanks && !input.target)
    throw new ArticlePark(
      "This site already ranks at position " +
        site.alreadyRanks.position +
        " for this query. Refresh the ranking page.",
    );
  const sheet =
    reusableEvidence(input, site) ??
    (await searchEvidence(input, runtime, site));
  for (const link of site.pages.slice(0, 2)) {
    const key = "evidence-site-" + link.n;
    const read = await runtime.read(key, link.url, input.market.language);
    if (!read.ok) {
      sheet.unread.push(read.unread);
      continue;
    }
    if (!belongsTo(new URL(read.page.url).hostname, input.profile.domain)) {
      sheet.unread.push({
        url: link.url,
        reason: "redirect",
        why: "Customer page redirected off-site.",
      });
      continue;
    }
    try {
      const offers = await extractPage(
        key,
        read.page,
        input,
        runtime,
        true,
        [],
      );
      link.says = productQuotes(read.page, offers);
    } catch (error) {
      if (!(error instanceof ArticleModelError)) throw error;
      sheet.unread.push({
        url: link.url,
        reason: "extraction-failed",
        why: error.message.slice(0, 300),
      });
    }
  }
  site.rivals = await rivalHosts(sheet, runtime);
  return sheet;
}
