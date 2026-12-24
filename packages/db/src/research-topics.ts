import type { Opportunity, ResearchCycle } from "@repo/contracts";
import { authority } from "./keyword-authority";
import {
  coverageIndex,
  demandScore,
  pageTypeOf,
  primaryTerm,
} from "./idea-rules";
import type { QueueCapacity } from "./idea-queue";
import { searchDemand } from "./search-opportunities";

export function researchTopics(
  topics: Opportunity[],
  queue: Pick<QueueCapacity, "rows" | "backlog">,
  rating: number | null,
  assessed: string[],
  stage: NonNullable<ResearchCycle["purchaseStage"]> | "initial",
) {
  const ceiling = authority(rating);
  const prior = new Set(assessed);
  const retained = new Set([
    ...queue.rows.filter((r) => r.active).map((r) => r.topic),
    ...queue.backlog.map((r) => r.topic.id),
  ]);
  const known = coverageIndex(
    queue.rows.flatMap((r) => [r.title, r.keyword, ...r.draftTitles]),
  );
  const direct: Opportunity[] = [];
  const candidates: { topic: Opportunity; rung: number; value: number }[] = [];
  for (const topic of topics) {
    const term = primaryTerm(topic);
    if (pageTypeOf(term) === "self-promo") continue;
    if (
      retained.has(topic.id) ||
      topic.questions.length ||
      searchDemand(topic.search).length
    ) {
      direct.push(topic);
      continue;
    }
    const first = topic.keywords[0];
    if (
      !first ||
      first.volume === null ||
      first.difficulty === null ||
      first.volume < 10 ||
      first.difficulty > ceiling + 5 ||
      (first.intent &&
        !["informational", "commercial"].includes(first.intent)) ||
      known.covers(term)
    )
      continue;
    const rung =
      first.volume >= 50 && first.difficulty <= ceiling
        ? 1
        : first.volume >= 20
          ? 2
          : 3;
    candidates.push({
      topic,
      rung,
      value: demandScore(first.volume, first.difficulty),
    });
  }
  const limit =
    stage === "wider"
      ? 90
      : stage === "initial" || stage === "overview"
        ? 30
        : 60;
  candidates.sort(
    (a, b) =>
      Number(prior.has(b.topic.id)) - Number(prior.has(a.topic.id)) ||
      a.rung - b.rung ||
      b.value - a.value ||
      a.topic.id.localeCompare(b.topic.id),
  );
  const selected: Opportunity[] = [];
  for (const { topic } of candidates) {
    if (selected.length >= limit && !prior.has(topic.id)) break;
    if (stage === "rank" && !prior.has(topic.id)) continue;
    if (known.covers(primaryTerm(topic))) continue;
    selected.push(topic);
    known.add(primaryTerm(topic));
  }
  return [...direct, ...selected];
}
