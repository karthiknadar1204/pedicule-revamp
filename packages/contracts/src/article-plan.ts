import type { ContentBrief } from "./content-queue";
import {
  articleRevision,
  type WritingPlan,
  type WritingTask,
  type ArticleBody,
  type ArticleReceipt,
  type ArticleRevision,
} from "./writing";

const formats = [
  [
    /\b(alternatives?|substitutes?|instead of)\b/i,
    "Alternatives",
    "Choose a replacement",
    "Define the use case",
    "Compare supported options",
    "Decide when to switch",
  ],
  [
    /\b(vs\.?|versus|compare|comparison|better than|which is better)\b/i,
    "Comparison",
    "Compare options",
    "Name the decision criteria",
    "Compare documented differences",
    "Show which option fits each use case",
  ],
  [
    /\b(checklist|check list|preflight)\b/i,
    "Checklist",
    "Check a result",
    "Define a passing result",
    "Give ordered checks",
    "Show how to resolve a failure",
  ],
  [
    /\b(faqs?|frequently asked|common questions)\b/i,
    "Frequently asked questions",
    "Resolve common questions",
    "Answer the main question first",
    "Group related questions",
    "Explain exceptions",
  ],
  [
    /\b(study|benchmark|survey|original research)\b/i,
    "Original study",
    "Interpret measured evidence",
    "Explain method and sample",
    "Report only documented observations",
    "Identify limitations",
  ],
  [
    /\b(reference|specifications?|glossary|definition|dimensions|requirements)\b/i,
    "Reference",
    "Look up a requirement",
    "Define the terms",
    "List documented constraints",
    "Give a worked example",
  ],
  [
    /\b(how (to|do|can)|tutorial|step.by.step|walkthrough)\b/i,
    "Tutorial",
    "Complete a task",
    "Explain prerequisites",
    "Walk through the steps",
    "Check the result",
  ],
  [
    /\b(tools?|software|platforms?|apps?|purchase|buyers?|products?|editor)\b/i,
    "Product guide",
    "Choose a workflow",
    "State the use case",
    "Show the product workflow",
    "Explain constraints",
  ],
] as const;

export function planArticle(brief: ContentBrief): WritingPlan | null {
  const { topic, research } = brief;
  if (
    !research ||
    research.status !== "ready" ||
    research.reasons.length ||
    !["create", "improve", "refresh"].includes(topic.action)
  )
    return null;
  const subject = [
    topic.title,
    ...topic.keywords.slice(0, 2).map((k) => k.keyword),
  ].join(" ");
  const match = formats.find(([pattern]) => pattern.test(subject));
  const format =
    topic.action !== "create"
      ? "Page improvement"
      : (match?.[1] ?? "Educational article");
  if (
    format === "Original study" &&
    !research.facts.some(
      (f) =>
        f.kind === "statistic" &&
        research.sources.some((s) => s.kind === "owned" && s.url === f.url),
    )
  )
    return null;
  const intent =
    topic.questions[0]?.text ??
    topic.search[0]?.query ??
    match?.[2] ??
    "Understand " + topic.title;
  const sections =
    format === "Page improvement"
      ? [
          "Answer the visitor’s question on the existing page",
          "Demonstrate a concrete before-and-after workflow",
          "Show how to check the result and address limitations",
        ]
      : match
        ? match.slice(3).map(String)
        : [
            "Answer the question directly",
            "Explain how the process works",
            "Show a practical example and limitations",
          ];
  return {
    format,
    intent,
    sections,
    contribution:
      research.contribution ??
      "Work through one realistic example using the supported evidence.",
  };
}

function preflight(task: WritingTask, article: ArticleBody) {
  const { brief } = task;
  const facts = brief.research!.facts;
  const issues = new Set<string>();
  const used = new Set<string>();
  const seen = new Set<string>();
  for (const section of article.sections) {
    const refs = section.factIds.map((id) => facts[id - 1]!);
    refs.forEach((f) => used.add(f.url));
    const heading = section.heading.toLowerCase();
    if (seen.has(heading)) issues.add("Check repeated section headings.");
    seen.add(heading);
    const text = [section.heading, ...section.paragraphs].join(" ");
    const evidence = refs
      .map((f) => f.quote)
      .join(" ")
      .toLowerCase();
    const figures =
      text.match(
        /(?:[$£€₹¥]\s*)?\d+(?:[.,]\d+)*(?:%|\s*(?:USD|EUR|GBP|INR))?/gi,
      ) ?? [];
    if (figures.some((value) => !evidence.includes(value.toLowerCase())))
      issues.add("Check numbers against the cited evidence.");
    if (
      refs.some(
        (f) =>
          f.quote.length > 85 &&
          text.toLowerCase().includes(f.quote.toLowerCase()),
      )
    )
      issues.add("Rewrite long passages shared with a source.");
  }
  if (used.size < 2) issues.add("Cite at least two supporting pages.");
  if (
    brief.topic.action !== "create" &&
    !brief.research!.sources.some((s) => s.kind === "owned" && used.has(s.url))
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
      ? { url: source.finalUrl ?? source.url, title: source.title }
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
    checks: preflight(task, article),
    researchAt: research.createdAt,
    receipt,
  });
}
