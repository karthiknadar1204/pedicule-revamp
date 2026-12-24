import type { ContentBrief } from "./content-queue";
import {
  articleRevision,
  type WritingPlan,
  type WritingTask,
  type ArticleBody,
  type ArticleReceipt,
  type ArticleRevision,
} from "./writing";

export function planArticle(brief: ContentBrief): WritingPlan | null {
  const { topic, research } = brief;
  if (
    !research ||
    research.status !== "ready" ||
    research.reasons.length ||
    !["create", "improve", "refresh"].includes(topic.action)
  )
    return null;
  if (research.details) {
    const { plan, reviews, pageText } = research.details;
    if (!plan || reviews.at(-1)?.problems.length !== 0) return null;
    if (topic.action === "create" && plan.format === "Page improvement")
      return null;
    if (
      topic.action !== "create" &&
      (!pageText || !plan.passage || !pageText.includes(plan.passage))
    )
      return null;
    if (
      plan.sections.some(
        (section) =>
          !section.factIds.length ||
          section.factIds.some((id) => !research.facts[id - 1]),
      )
    )
      return null;
    if (
      plan.format === "Original study" &&
      !plan.sections.some((s) =>
        s.factIds.some((id) => {
          const f = research.facts[id - 1];
          return (
            f?.kind === "statistic" &&
            research.sources.some((p) => p.kind === "owned" && p.url === f.url)
          );
        }),
      )
    )
      return null;
    return {
      strategy: plan,
      format: plan.format,
      intent: plan.intent,
      sections: plan.sections.map((s) => s.heading),
      contribution: plan.contribution,
    };
  }
  return {
    format: "Agent brief",
    intent: topic.questions[0]?.text ?? topic.search[0]?.query ?? topic.title,
    sections: brief.outline.length ? brief.outline : [topic.nextStep],
    contribution: research.contribution ?? topic.reason,
  };
}

function figures(text: string) {
  return (
    text.match(
      /(?:[$£€₹¥]\s*)?\d+(?:[.,]\d+)*(?:%|\s*(?:USD|EUR|GBP|INR))?/gi,
    ) ?? []
  ).map((v) => v.replace(/\s/g, "").toLowerCase());
}

export function articleChecks(brief: ContentBrief, article: ArticleBody) {
  const research = brief.research;
  if (!research) return ["Recheck this revision against the current research."];
  const { facts } = research;
  const issues = new Set<string>();
  const owned = new Set(
    research.sources.filter((s) => s.kind === "owned").map((s) => s.url),
  );
  const used = new Set<string>();
  const seen = new Set<string>();
  const opening = [
    article.title,
    article.description,
    article.introduction,
  ].join(" ");
  const allText = [
    opening,
    ...article.sections.flatMap((s) => [s.heading, ...s.paragraphs]),
  ]
    .join(" ")
    .toLowerCase();
  if (
    facts.some(
      (f) => f.quote.length > 85 && allText.includes(f.quote.toLowerCase()),
    )
  )
    issues.add("Rewrite long passages shared with a source.");
  const checkFigures = (text: string, evidence: string) => {
    const supported = new Set(figures(evidence));
    if (figures(text).some((v) => !supported.has(v)))
      issues.add("Check numbers against the cited evidence.");
  };
  for (const section of article.sections) {
    const refs = section.factIds.flatMap((id) => facts[id - 1] ?? []);
    refs.forEach((f) => used.add(f.url));
    if (refs.length !== section.factIds.length)
      issues.add("Check missing evidence for this section.");
    if (
      brief.topic.action !== "create" &&
      refs.some(
        (f) =>
          !owned.has(f.url) && ["capability", "price", "step"].includes(f.kind),
      )
    ) {
      issues.add(
        "Check for features attributed to this product using another provider’s documentation.",
      );
    }
    const heading = section.heading.toLowerCase();
    if (seen.has(heading)) issues.add("Check repeated section headings.");
    seen.add(heading);
    checkFigures(
      [section.heading, ...section.paragraphs].join(" "),
      refs.map((f) => f.quote).join(" "),
    );
  }
  const cited = new Set(article.sections.flatMap((s) => s.factIds));
  checkFigures(
    opening,
    facts
      .filter((_, i) => cited.has(i + 1))
      .map((f) => f.quote)
      .join(" "),
  );
  if (used.size < 2) issues.add("Cite at least two supporting pages.");
  if (
    brief.topic.action !== "create" &&
    ![...used].some((url) => owned.has(url))
  )
    issues.add("Check the proposed changes against the existing website.");
  return [...issues];
}

export function prepareRevision(
  task: WritingTask,
  article: ArticleBody,
  method: ArticleRevision["method"],
  receipt: ArticleReceipt | null,
) {
  const { brief } = task;
  const research = brief.research;
  if (
    !research ||
    research.status !== "ready" ||
    Date.parse(research.expiresAt) <= Date.now()
  )
    return null;
  if (
    article.sections.some(
      (s) =>
        s.factIds.some((id) => !research.facts[id - 1]) ||
        s.linkIds.some((id) => !brief.internalLinks[id - 1]),
    )
  )
    return null;
  const sources = research.facts.map((f) => {
    const source = research.sources.find((s) => s.url === f.url && !s.error);
    return source
      ? {
          url: source.finalUrl ?? source.url,
          title: source.title,
          quote: f.quote,
        }
      : null;
  });
  if (sources.some((s) => !s)) return null;
  return articleRevision.parse({
    id: crypto.randomUUID(),
    briefId: brief.id,
    revision: task.baseRevision + 1,
    createdAt: new Date().toISOString(),
    method,
    plan: task.plan,
    article,
    sources,
    links: brief.internalLinks,
    checks: articleChecks(brief, article),
    researchAt: research.createdAt,
    receipt,
  });
}
