import { demandScore } from "./idea-rules";
import { authority } from "./keyword-authority";
export { authority } from "./keyword-authority";
import {
  topicTerms,
  sourceDomain,
  type CrawlPage,
  type KeywordResearch,
  type Opportunity,
  type OpportunityAction,
  type OpportunityQuestion,
} from "@repo/contracts";
import {
  featureLimit,
  guideFeature,
  matchingPages,
  pageIndex,
  pageKey,
  unsupported,
} from "./opportunity-matching";
import { searchDemand } from "./search-opportunities";
import { clusterTopics } from "./topic-clustering";

type Topic = ReturnType<typeof clusterTopics>[number];
type Keyword = Topic["keywords"][number];
type Context = {
  questions: OpportunityQuestion[];
  keywords: KeywordResearch["keywords"];
  pages: CrawlPage[];
  search: Opportunity["search"];
  domain: string | null;
  competitors: string[];
  rating: number | null;
  thresholds?: { minVolume: number; maxDifficulty: number };
  truncated: boolean;
  year: number;
};
type Evidence = ReturnType<typeof examine>;
type Decision = Pick<Opportunity, "action" | "reason" | "nextStep">;
type Index = ReturnType<typeof pageIndex>;

function demand(k: Keyword) {
  return demandScore(k.volume, k.difficulty);
}

function primary(topic: Topic) {
  const title = new Set(topicTerms(topic.title));
  function relevance(k: Keyword) {
    const terms = new Set(topicTerms(k.keyword));
    const overlap = [...terms].filter((t) => title.has(t)).length;
    return overlap / Math.max(1, title.size + terms.size - overlap);
  }
  return [...topic.keywords].sort(
    (a, b) =>
      Number(b.volume !== null && b.difficulty !== null) -
        Number(a.volume !== null && a.difficulty !== null) ||
      relevance(b) - relevance(a) ||
      demand(b) - demand(a) ||
      a.keyword.localeCompare(b.keyword),
  );
}

function organic(keywords: Keyword[], domain: string | null) {
  const urls = new Set<string>();
  return keywords
    .flatMap((k) => k.results)
    .filter((r) => {
      if (r.position > 10) return false;
      if (
        r.domain === domain ||
        r.domain.endsWith("." + domain) ||
        urls.has(r.url)
      )
        return false;
      urls.add(r.url);
      return true;
    });
}

function examine(topic: Topic, ctx: Context, index: Index) {
  const { questions, title } = topic;
  const keywords = primary(topic);
  const words = new Set(
    [title, ...keywords.map((k) => k.keyword)].map((t) =>
      topicTerms(t).sort().join(" "),
    ),
  );
  const search = ctx.search.filter((s) =>
    words.has(topicTerms(s.query).sort().join(" ")),
  );
  const pages = matchingPages(index, title, questions, search);
  const articles = pages.filter(
    (p) =>
      p.page.purpose === "article" &&
      (p.exact || search.some((s) => pageKey(s.page) === pageKey(p.page.url))),
  );
  const misses = questions.reduce((n, q) => n + q.misses, 0);
  const answered = questions.reduce((n, q) => n + q.answers, 0);
  const lost = questions.reduce((n, q) => n + q.lostCitations, 0);
  const rivals = new Set(questions.flatMap((q) => q.recommended));
  const comparisons = [...new Set(questions.flatMap((q) => q.comparisons))];
  const results = organic(keywords, ctx.domain);
  const tools = new Set(
    results
      .filter(
        (r) =>
          /\b(?:calculator|checker|estimator|generator|converter|tester|simulator|validator)\b/i.test(
            r.title,
          ) && !/^\s*(?:how|best|top|\d+\s)/i.test(r.title),
      )
      .map((r) => sourceDomain(r.domain)),
  );
  const gap = questions.map((q) => unsupported(index, q.text)).find(Boolean);
  const feature = guideFeature(index, title, questions);
  const key = keywords[0];
  const ceiling = ctx.thresholds?.maxDifficulty ?? authority(ctx.rating);
  const eligible =
    !!key &&
    (key.volume ?? 0) >= (ctx.thresholds?.minVolume ?? 50) &&
    key.difficulty !== null &&
    key.difficulty <= ceiling;
  const qualified = searchDemand(search);
  const impressions = qualified.reduce((n, s) => n + s.impressions, 0);
  const proven =
    misses >= 2 || lost > 0 || rivals.size > 0 || qualified.length > 0;
  const rankMiss = keywords.some((k) => k.results.length && k.position == null);
  const commercial =
    questions.some((q) =>
      /buy|purchase|evaluate|compare|decision/i.test(q.intent),
    ) ||
    keywords.some(
      (k) => k.intent === "commercial" || k.intent === "transactional",
    );
  return {
    title,
    keywords,
    key,
    pages,
    articles,
    misses,
    answered,
    lost,
    rivals,
    comparisons,
    results,
    tools,
    gap,
    feature,
    limit: featureLimit(index, title),
    ceiling,
    eligible,
    impressions,
    proven,
    rankMiss,
    commercial,
    search,
  };
}

function decide(
  e: Evidence,
  ctx: Context,
  index: Index,
  questions: OpportunityQuestion[],
): Decision {
  const choose = (
    action: OpportunityAction,
    reason: string,
    nextStep: string,
  ) => ({ action, reason, nextStep });
  const { title, key, pages, articles, misses, answered } = e;
  const page = articles[0] ?? pages[0];
  if (!index.length)
    return choose(
      "defer",
      "No verified website pages are available to check coverage.",
      "Complete a website crawl before recommending content.",
    );
  if (e.limit)
    return choose(
      "gap",
      "The website describes a limitation for this capability.",
      "Check the restriction on the cited page before proposing content.",
    );
  if (e.gap)
    return choose(
      "gap",
      `The website does not confirm “${e.gap}” for this request.`,
      `Verify “${e.gap}” in the product before making a claim. Hold this topic until there is supporting evidence.`,
    );
  const target = key?.keyword ?? title;
  const tokens = new Set(topicTerms(title));
  const competitor = ctx.competitors.some((domain) =>
    tokens.has(domain.split(".")[0]!),
  );
  if (!questions.length && (competitor || key?.source === "Competitor"))
    return choose(
      "defer",
      "This search focuses on a competitor.",
      "Check comparative evidence before proposing a comparison.",
    );
  if (!questions.length && !e.feature && !page?.exact && !e.search.length) {
    const known = index.some((p) => [...tokens].every((t) => p.words.has(t)));
    if (!known)
      return choose(
        "defer",
        "The website does not substantiate this search topic.",
        "Look for first-party product evidence before targeting this search.",
      );
  }
  if (e.comparisons.length)
    return choose(
      "external",
      "A cited comparison omitted the brand in a verified page inspection.",
      "Check the publisher’s criteria and identify a verifiable product fact that would support inclusion.",
    );
  if (articles.length > 1)
    return choose(
      "consolidate",
      `${articles.length} articles cover the same subject.`,
      "Compare the articles and their search queries. Preserve distinct intent and combine only overlapping sections.",
    );
  const article = articles[0];
  if (article) {
    const dated =
      article.title.match(/\b(20\d{2})\b/) ??
      article.page.text.match(
        /(?:last updated|as of|updated on)\s+[^.!?]{0,30}?\b(20\d{2})\b/i,
      );
    if (dated && Number(dated[1]) < ctx.year - 1)
      return choose(
        "refresh",
        `The existing article refers to ${dated[1]}.`,
        "Check the dated claims against current product evidence and update the existing article.",
      );
  }
  if (
    page &&
    !ctx.truncated &&
    index.length > 1 &&
    !page.linked &&
    new URL(page.page.url).pathname !== "/" &&
    page.page.purpose !== "home" &&
    (page.exact || e.search.length)
  )
    return choose(
      "link",
      "No other crawled page links to this page.",
      `Link to the existing page from a relevant section about ${target}.`,
    );
  if (
    e.tools.size >= 2 &&
    page &&
    e.tools.size >= e.results.length / 2 &&
    !index.some(
      (p) =>
        /calculator|checker|converter|generator/i.test(p.title) &&
        topicTerms(target).every((w) => p.words.has(w)),
    )
  )
    return choose(
      "tool",
      `${e.tools.size} ranking sites offer an interactive result.`,
      "Evaluate a free interactive tool that demonstrates a verified capability before planning an article.",
    );
  if (!e.proven && !e.eligible) {
    if (key?.difficulty != null && key.difficulty > e.ceiling)
      return choose(
        "defer",
        `Difficulty ${key.difficulty} exceeds the site’s current target of ${e.ceiling}.`,
        "Look for a narrower query or stronger direct evidence of demand.",
      );
    return choose(
      "defer",
      "There is too little search or AI evidence to prioritize this topic.",
      "Check the next keyword or visibility report for measurable demand.",
    );
  }
  if (
    e.feature &&
    e.eligible &&
    !ctx.truncated &&
    !e.search.length &&
    !articles.length &&
    !pages.some((p) => p.exact || p.page.purpose === "article") &&
    !questions.some((q) => q.targetUrl)
  )
    return choose(
      "create",
      `“${e.feature.title}” confirms the feature, but the crawl found no dedicated guide.`,
      `Draft one guide about “${title}” using the verified product workflow.`,
    );
  if (page) {
    const why = misses
      ? `${misses} of ${answered} AI answers omitted the brand.`
      : e.lost
        ? "A previously cited page lost coverage."
        : e.impressions
          ? `The query received ${e.impressions} search impressions.`
          : e.rankMiss
            ? "The site was absent from the sampled results."
            : "Search demand is measurable.";
    if (page.exact && page.page.text.length >= 1500 && !e.proven && !e.rankMiss)
      return choose(
        "defer",
        "An existing page covers this topic and no visibility loss was detected.",
        "Monitor the current page before making another one.",
      );
    return choose(
      "improve",
      `${why} The ${page.page.purpose === "home" ? "homepage" : "existing page"} already covers this topic.`,
      `Add a worked example for “${title}” to “${page.title}”. Show the steps, the result and the limits of the feature.`,
    );
  }
  if (questions.length && !ctx.truncated && !e.feature)
    return choose(
      "gap",
      "No first-party evidence confirms the requested capability.",
      "Verify the product behaviour before proposing an article.",
    );
  return choose(
    "defer",
    "The available evidence does not establish a content gap.",
    "Confirm website coverage and product fit before creating a page.",
  );
}

export function competition(key: Keyword | undefined): Opportunity["factors"] {
  if (!key) return [];
  const top = key.results.filter((row) => row.position <= 10);
  const forums =
    (key.forumBlocks ?? 0) +
    top.filter((row) =>
      /(^|\.)(reddit\.com|quora\.com|stackexchange\.com|stackoverflow\.com|news\.ycombinator\.com|facebook\.com|medium\.com|substack\.com|dev\.to|hashnode\.dev|github\.io|wordpress\.com|blogspot\.com|tumblr\.com|pinterest\.com)$/i.test(
        row.domain,
      ),
    ).length;
  const old = top.filter(
    (row) =>
      row.publishedAt &&
      Date.now() - Date.parse(row.publishedAt) > 2 * 365 * 86400000,
  ).length;
  const penalty = key.aiOverview && key.intent === "informational" ? 2 : 0;
  if (!forums && !old && !penalty) return [];
  return [
    {
      label: "Page-one competition",
      points: Math.min(4, forums * 2) + Math.min(3, old) - penalty,
      reason: `${forums} community results or discussion blocks and ${old} results over two years old.${penalty ? " Google also showed an AI Overview." : ""}`,
    },
  ];
}

function factors(
  e: Evidence,
  action: OpportunityAction,
  rating: number | null,
): Opportunity["factors"] {
  if (action === "defer" || action === "gap") return [];
  const base = e.key ? demand(e.key) : 0;
  const kd = e.key?.difficulty;
  const effort = {
    link: 10,
    improve: 8,
    refresh: 7,
    external: 5,
    consolidate: 4,
    create: 3,
    tool: 1,
  }[action];
  const demandPoints = Math.min(35, Math.round(10 * Math.log10(1 + base)));
  return [
    {
      label: "Search demand",
      points: demandPoints,
      reason:
        e.key?.volume != null
          ? `${e.key.volume} searches ÷ (1 + ${kd ?? "50 (difficulty unknown)"} ÷ 20) = ${Number(base.toFixed(1))}. Points use 10 × log10(1 + demand), capped at 35.`
          : "No measured volume for this topic.",
    },
    {
      label: "AI visibility",
      points: Math.min(
        25,
        Math.round((15 * e.misses) / Math.max(1, e.answered)) +
          Math.min(5, e.rivals.size * 3) +
          Math.min(5, e.lost * 5),
      ),
      reason: e.answered
        ? `${e.misses} omissions in ${e.answered} answers, ${e.rivals.size} recommended competitors and ${e.lost} lost citations.`
        : "No eligible AI answers for this topic.",
    },
    {
      label: "Buying intent",
      points: e.commercial ? 10 : 0,
      reason: e.commercial
        ? "Buyer evaluation or purchase intent is present."
        : "No direct buying intent was measured.",
    },
    {
      label: "Google visibility",
      points: Math.min(
        10,
        (e.rankMiss ? 5 : 0) + Math.min(5, Math.ceil(e.impressions / 10)),
      ),
      reason: `${e.impressions ? e.impressions + " impressions from sustained queries outside the top ten." : "No qualifying Search Console demand."}${e.rankMiss ? " The site was absent from a sampled results page." : ""}`,
    },
    ...competition(e.key),
    {
      label: "Site strength",
      points: kd != null && kd <= e.ceiling ? 10 : 0,
      reason: `Domain strength ${rating ?? "unknown"} sets a target difficulty of ${e.ceiling} or lower. Keyword difficulty is ${kd ?? "unknown"}.`,
    },
    {
      label: "Estimated effort",
      points: effort,
      reason:
        effort >= 7
          ? "Existing content can be updated with relatively little work."
          : "This action requires additional research, development or coordination.",
    },
  ];
}

export function planTopics(ctx: Context): Opportunity[] {
  const index = pageIndex(ctx.pages);
  const topics = clusterTopics(ctx.questions, ctx.keywords).map((topic) => {
    const e = examine(topic, ctx, index);
    const decision = decide(e, ctx, index, topic.questions);
    const scoreParts = factors(e, decision.action, ctx.rating);
    const sources = [
      ...e.comparisons.map((url) => ({
        url,
        title: "Verified comparison",
        position: null,
      })),
      ...e.results
        .filter((r) => !e.comparisons.includes(r.url))
        .map(({ url, title, position }) => ({
          url,
          title,
          position,
        })),
    ];
    const evidence = e.limit
      ? [e.limit]
      : decision.action === "create" && e.feature
        ? [e.feature]
        : e.articles.length
          ? e.articles
          : e.pages.slice(0, 1);
    return {
      ...decision,
      id: topic.id,
      title: topic.title,
      questions: topic.questions,
      search: e.search,
      keywords: e.keywords.map(
        ({
          keyword,
          cluster,
          volume,
          difficulty,
          intent,
          position,
          checkedAt,
        }) => ({
          keyword,
          ...(cluster && { cluster }),
          volume,
          difficulty,
          intent,
          position,
          checkedAt,
        }),
      ),
      pages: evidence.slice(0, 5).map((p) => ({
        title: p.title,
        url: p.page.url,
        evidence: p.evidence,
      })),
      sources: sources.slice(0, 12),
      peopleAlsoAsk: [
        ...new Set(e.keywords.flatMap((k) => k.peopleAlsoAsk ?? [])),
      ].slice(0, 12),
      relatedSearches: [
        ...new Set(e.keywords.flatMap((k) => k.relatedSearches ?? [])),
      ].slice(0, 12),
      score: scoreParts.reduce((n, f) => n + f.points, 0),
      factors: scoreParts,
    };
  });
  return topics.sort(
    (a, b) =>
      b.score - a.score ||
      b.questions.length - a.questions.length ||
      a.id.localeCompare(b.id),
  );
}
