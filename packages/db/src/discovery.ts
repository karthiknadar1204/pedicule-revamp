import { createHash } from "node:crypto";
import {
  discoveryEvidence,
  discovery,
  type KeywordCountry,
  type KeywordResearch,
  type Discovery,
  type CrawlPage,
  type Opportunity,
  type OpportunityReport,
  type TopicDecision,
} from "@repo/contracts";
import {
  alreadyRanks,
  demandSource,
  passesJudge,
  primaryTerm,
  pageTypeOf,
} from "./idea-rules";

import { authority, competition } from "./opportunity-planner";

import { sql } from "drizzle-orm";
import type { ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

export async function readDiscovery(
  tx: Tx,
  {
    workspaceId,
    projectId,
    country,
  }: ProviderScope & { country: KeywordCountry },
): Promise<
  (Discovery & Pick<OpportunityReport, "thresholds">) | "pending" | null
> {
  const {
    rows: [latest],
  } = await tx.execute<{
    discovery: unknown;
    active: boolean;
    volume: unknown;
    difficulty: unknown;
  }>(sql`
   select i.discovery, i.research->'minVolume' as volume, i.research->'maxDifficulty' as difficulty, i.stopped_at is null and i.error is null and (i.expires_at is null or i.expires_at>now()) as active
   from content_connections c join content_intelligence i
   on (i.workspace_id,i.project_id,i.grant_id)=(c.workspace_id,c.project_id,c.launch_id)
   where c.workspace_id=${workspaceId} and c.project_id=${projectId} and c.queue_revoked_at is null
   order by i.created_at desc limit 1`);
  if (!latest) return null;
  const parsed = discovery.safeParse(latest.discovery);
  if (!parsed.success) return latest.active ? "pending" : null;
  if (parsed.data.country !== country) return null;
  if (Date.now() - Date.parse(parsed.data.assessedAt) > 7 * 86400000)
    return "pending";
  if (
    typeof latest.volume === "number" &&
    typeof latest.difficulty === "number"
  )
    return {
      ...parsed.data,
      thresholds: {
        minVolume: latest.volume,
        maxDifficulty: latest.difficulty,
      },
    };
  return parsed.data;
}

const clean = (value: string) =>
  value.normalize("NFC").replace(/\s+/gu, " ").trim();
function supported(choice: TopicDecision, pages: CrawlPage[]) {
  const page = pages.find((p) => p.url === choice.url);
  const quote = choice.quote && clean(choice.quote);
  if (!page || !quote || quote.length < 8) return null;
  if (
    ![page.title, page.description, page.text, ...page.headings].some(
      (t) => t && clean(t).includes(quote),
    )
  )
    return null;
  return {
    title: page.title || page.subject || page.url,
    url: page.url,
    evidence: quote,
  };
}

function defer(topic: Opportunity, reason: string): Opportunity {
  return {
    ...topic,
    score: 0,
    factors: [],
    action: "defer",
    reason,
    nextStep: "Reassess when the site or search evidence changes.",
  };
}

function current(
  topic: Opportunity,
  choice: TopicDecision | undefined,
): choice is TopicDecision {
  return (
    !!choice &&
    choice.evidence ===
      createHash("sha256").update(discoveryEvidence(topic)).digest("hex")
  );
}

export function reviewedSearches(
  topics: readonly Opportunity[],
  choices: readonly TopicDecision[],
) {
  const byId = new Map(choices.map((c) => [c.id, c]));
  const approved: string[] = [];
  const excluded: string[] = [];
  for (const topic of topics) {
    const choice = byId.get(topic.id);
    if (!current(topic, choice)) continue;
    const accepted =
      passesJudge(choice) &&
      ["create", "improve", "refresh"].includes(choice.action) &&
      pageTypeOf(primaryTerm(topic)) !== "self-promo";
    const terms = accepted ? approved : excluded;
    terms.push(
      topic.title,
      ...topic.keywords.map((k) => k.keyword),
      ...topic.search.map((s) => s.query),
    );
  }
  return { approved, excluded };
}

function assessed(
  topic: Opportunity,
  pages: CrawlPage[],
  truncated: boolean,
  rating: number | null,
  choice: TopicDecision,
  thresholds: OpportunityReport["thresholds"],
  measurement: KeywordResearch["keywords"][number] | undefined,
): Opportunity {
  const {
    fit,
    evergreen,
    pitch,
    intent,
    pillar,
    coverageGap,
    competitor,
    audience,
    outline,
    action,
    reason,
    nextStep,
  } = choice;
  const result: Opportunity = {
    ...topic,
    action,
    reason,
    nextStep,
    assessment: {
      fit,
      evergreen,
      pitch,
      intent,
      pillar: topic.keywords[0]?.cluster ?? pillar,
      coverageGap,
      competitor,
      audience,
      outline,
    },
  };
  if (action === "defer" || action === "gap")
    return { ...result, score: 0, factors: [] };
  if (
    action === "external" ||
    action === "tool" ||
    action === "link" ||
    action === "consolidate"
  ) {
    if (action !== topic.action)
      return defer(
        result,
        "The proposed action has no matching measured evidence.",
      );
    return result;
  }
  const page = supported(choice, pages);
  if (!page || !outline.length)
    return defer(
      result,
      "A current customer page must support the proposed work.",
    );
  if (!passesJudge(choice) || pageTypeOf(primaryTerm(topic)) === "self-promo")
    return defer(
      result,
      "This topic is promotional, short-lived or poorly aligned with buyer intent.",
    );
  const key = topic.keywords[0];
  const source = demandSource(
    result,
    thresholds ?? { minVolume: 50, maxDifficulty: authority(rating) },
  );
  const measured = key && source === "measured";
  const organic = source === "search";
  if (!source)
    return defer(
      result,
      "No qualifying search or buyer demand supports the proposed work.",
    );
  if (action === "create") {
    if (
      truncated ||
      topic.action === "consolidate" ||
      topic.action === "refresh" ||
      topic.keywords.some((k) => k.position !== null && k.position <= 10) ||
      alreadyRanks(primaryTerm(topic), topic.search) ||
      topic.search.some((s) => s.position !== null && s.position <= 10) ||
      topic.pages.some((x) =>
        pages.some((p) => p.url === x.url && p.purpose === "article"),
      )
    )
      return defer(
        result,
        "Check existing coverage and search intent before proposing another article.",
      );
  }
  const factors = topic.factors.length
    ? [...topic.factors]
    : [
        {
          label: "Demand",
          points: measured
            ? Math.min(
                35,
                Math.round(
                  10 * Math.log10(1 + key.volume! / (1 + key.difficulty! / 20)),
                ),
              )
            : organic
              ? 10
              : 5,
          reason: measured
            ? "Measured demand meets the site difficulty threshold."
            : organic
              ? "Search Console confirms sustained demand beyond the first page."
              : "Buyer answers indicate a coverage gap.",
        },
      ];
  if (measurement) {
    const previous = factors.findIndex(
      (f) => f.label === "Page-one competition",
    );
    if (previous >= 0) factors.splice(previous, 1);
    factors.push(...competition({ ...measurement, intent }));
  }
  factors.push({
    label: "Audience fit",
    points: Math.round(fit * 10),
    reason: coverageGap || reason,
  });
  return {
    ...result,
    pages: [page, ...topic.pages.filter((p) => p.url !== page.url)],
    factors,
    score: factors.reduce((sum, p) => sum + p.points, 0),
  };
}

export function applyDiscovery(
  report: OpportunityReport,
  pages: CrawlPage[],
  truncated: boolean,
  review: Discovery | "pending",
  measurements?: Map<string, KeywordResearch["keywords"][number]>,
) {
  const decisions = new Map(
    (review === "pending" ? [] : review.choices).map((d) => [d.id, d]),
  );
  return report.topics
    .map((topic) => {
      const choice = decisions.get(topic.id);
      if (!current(topic, choice))
        return defer(topic, "Awaiting an assessment of the current evidence.");
      return assessed(
        topic,
        pages,
        truncated,
        report.rating,
        choice,
        report.thresholds,
        measurements?.get(primaryTerm(topic)),
      );
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}
