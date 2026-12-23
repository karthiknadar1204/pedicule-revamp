import {
  topicTerms,
  contentBrief,
  type ContentBrief,
  type CrawlPage,
  type Opportunity,
} from "@repo/contracts";
import { pageKey } from "./opportunity-matching";

function structure(topic: Opportunity, audience: string[]) {
  const { title, action, questions, pages } = topic;
  switch (action) {
    case "link":
      return [
        `Identify pages where readers need help with “${title}”.`,
        "Choose a descriptive link from a relevant paragraph.",
        "Check the destination and verify the new incoming link.",
      ];
    case "consolidate":
      return [
        `Compare the intent of the ${pages.length} pages about “${title}”.`,
        "Keep distinct answers and select a primary page for the overlap.",
        "Map affected internal links and any redirects before merging.",
      ];
    case "external":
      return [
        `Check how the comparison covers “${title}”.`,
        "Compare the publisher’s criteria with the verified product features.",
        "Prepare a factual correction with its source for review.",
      ];
    case "tool":
      return [
        `Define the input and result for “${title}”.`,
        "Compare the ranking tools and identify one useful workflow.",
        "Specify one example, error cases and an accessible result.",
      ];
    case "refresh":
      return [
        `Identify dated guidance about “${title}”.`,
        "Verify changed facts and examples against current product evidence.",
        "Preserve accurate guidance, useful headings and working links.",
      ];
    case "create":
    case "improve":
      return [
        `Explain when “${title}” is useful for ${audience.join(", ")}.`,
        action === "create"
          ? "Introduce the verified workflow and list its prerequisites."
          : "Show a before-and-after example alongside the existing feature description.",
        ...questions.map((q) => q.text),
        "Describe the steps and limitations supported by the product evidence.",
      ];
    default:
      throw new Error("Ineligible content opportunity");
  }
}

function measurement(topic: Opportunity) {
  const answers = topic.questions.reduce((n, q) => n + q.answers, 0);
  const misses = topic.questions.reduce((n, q) => n + q.misses, 0);
  const target = topic.keywords[0]?.keyword ?? topic.title;
  const criteria = [
    "Compare the 28 days before and after verified publication.",
    topic.questions.length &&
      `Track mentions and owned citations on the same questions and providers.${answers ? ` At discovery, ${answers - misses} of ${answers} answers mentioned the brand.` : ""}`,
    topic.keywords.length &&
      `Check whether clicks and impressions for “${target}” increase on the target page.`,
    "Treat missing measurements as inconclusive.",
  ];
  return criteria.filter(Boolean).join(" ");
}

function references(
  pages: CrawlPage[],
  topic: Opportunity,
  destination: string | null,
) {
  const terms = new Set(
    topicTerms(
      [topic.title, ...topic.keywords.map((k) => k.keyword)].join(" "),
    ),
  );
  const candidates = pages.filter(
    (page) =>
      page.purpose !== "other" &&
      (!destination || pageKey(page.url) !== pageKey(destination)),
  );
  const internalLinks = candidates
    .map((page) => {
      const title = page.title ?? page.subject ?? page.url;
      const words = new Set(topicTerms([title, ...page.headings].join(" ")));
      const match = [...words].filter((t) => terms.has(t)).length;
      return { title, url: page.url, match };
    })
    .filter((p) => p.match > 0)
    .sort((a, b) => b.match - a.match || a.url.localeCompare(b.url))
    .slice(0, 8);
  const recentGuides = candidates
    .filter((page) => page.purpose === "article")
    .slice(0, 4)
    .map((page) => ({
      url: page.url,
      title: page.title ?? page.subject ?? page.url,
      headings: page.headings.slice(0, 8),
      opening: page.text.trim().split(/\s+/).slice(0, 6).join(" "),
    }));
  return { internalLinks, recentGuides };
}

type BriefInputs = Pick<
  ContentBrief,
  | "workspaceId"
  | "projectId"
  | "context"
  | "from"
  | "to"
  | "timeZone"
  | "policy"
> & {
  pages: CrawlPage[];
  buyers: Map<string, string>;
};

export function buildContentBrief(
  { pages, buyers, ...input }: BriefInputs,
  topic: Opportunity,
): ContentBrief {
  const audience = [
    ...new Set(topic.questions.flatMap((q) => buyers.get(q.id) ?? [])),
  ];
  if (
    topic.assessment?.audience &&
    !audience.includes(topic.assessment.audience)
  )
    audience.push(topic.assessment.audience);
  if (!audience.length)
    audience.push(
      `people searching for “${topic.keywords[0]?.keyword ?? topic.title}”`,
    );
  const destination =
    topic.action === "create" || topic.action === "tool"
      ? null
      : topic.action === "external"
        ? (topic.sources[0]?.url ?? null)
        : (topic.pages[0]?.url ?? null);
  return contentBrief.parse({
    ...input,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    country: input.context.country,
    topic,
    audience,
    destination,
    outline: topic.assessment?.outline.length
      ? topic.assessment.outline
      : structure(topic, audience),
    measurement: measurement(topic),
    estimatedCostMicros: 0,
    ...references(pages, topic, destination),
  });
}
