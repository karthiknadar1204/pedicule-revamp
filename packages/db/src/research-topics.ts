import type {
  Discovery,
  Opportunity,
  ResearchCycle,
  TopicDecision,
} from "@repo/contracts";
import { authority } from "./keyword-authority";
import {
  coverageIndex,
  formatCapacity,
  researchValue,
  pageTypeOf,
  passesJudge,
  primaryTerm,
} from "./idea-rules";
import type { QueueCapacity } from "./idea-queue";
import { searchDemand } from "./search-opportunities";
import { normalizeSeed } from "./keyword-seeds";

type Stage = NonNullable<ResearchCycle["purchaseStage"]> | "initial";
type Inventory = Pick<QueueCapacity, "rows" | "backlog" | "ageDays" | "now">;

export type ResearchScreen = {
  stage: Stage | "finish";
  ceiling: number;
  needed: number;
  visible: number;
  existing: string[];
  destinations: string[];
  direct: string[];
  refused: string[];
  batches: number;
  widerBatches: number;
  demand: {
    measured: number;
    withDemand: number;
    tooDifficult: number;
    strictKept: number;
  };
};

function level(topic: Opportunity, ceiling: number) {
  const key = topic.keywords[0];
  if (!key || key.volume === null || key.difficulty === null) return 0;
  if (key.volume >= 50 && key.difficulty <= ceiling) return 1;
  return key.volume >= 20 ? 2 : 3;
}

function retainedIds(queue: Inventory) {
  return [
    ...queue.rows.filter((r) => r.active).map((r) => r.topic),
    ...queue.backlog.map((r) => r.topic.id),
  ];
}

function directDemand(topic: Opportunity) {
  return topic.questions.length > 0 || searchDemand(topic.search).length > 0;
}

export function researchTopics(
  topics: Opportunity[],
  queue: Inventory,
  rating: number | null,
  assessed: string[],
  stage: Stage,
) {
  const ceiling = authority(rating);
  const prior = new Set(assessed);
  const retained = new Set(retainedIds(queue));
  const known = coverageIndex(
    queue.rows.flatMap((r) => [r.title, r.keyword, ...r.draftTitles]),
  );
  const direct: Opportunity[] = [];
  const candidates: { topic: Opportunity; rung: number; value: number }[] = [];
  for (const topic of topics) {
    const term = primaryTerm(topic);
    if (pageTypeOf(term) === "self-promo") continue;
    if (retained.has(topic.id) || directDemand(topic)) {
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
      known.covers(term)
    )
      continue;
    const rung = level(topic, ceiling);
    if ((stage === "initial" || stage === "overview") && rung > 1) continue;
    candidates.push({ topic, rung, value: researchValue(first) });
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
      (stage === "wider" ? 0 : a.rung - b.rung) ||
      b.value - a.value ||
      a.topic.id.localeCompare(b.topic.id),
  );
  const selected: Opportunity[] = [];
  const formats = formatCapacity(
    queue.ageDays,
    queue.rows.filter((r) => r.active),
    queue.now,
  );
  for (const { topic } of candidates) {
    if (selected.length >= limit && !prior.has(topic.id)) break;
    if (stage === "rank" && !prior.has(topic.id)) continue;
    const term = primaryTerm(topic);
    if (known.covers(term)) continue;
    const type = pageTypeOf(term);
    if (type === "versus") {
      if (!formats.versus) continue;
      formats.versus--;
    }
    if (type === "listicle" || type === "glossary") {
      if (!formats.listLike) continue;
      formats.listLike--;
    }
    selected.push(topic);
    known.add(term);
  }
  return [...direct, ...selected];
}

export function screenResearch({
  topics,
  queue,
  rating,
  stage,
  previous,
  refused,
  raw,
  savedOnly,
}: {
  topics: Opportunity[];
  queue: QueueCapacity;
  rating: number | null;
  stage: Stage;
  previous: Discovery | null;
  refused: string[];
  raw: { keyword: string; volume: number | null; difficulty: number | null }[];
  savedOnly: boolean;
}) {
  const existing = retainedIds(queue);
  const active = new Set(existing);
  const known = coverageIndex(refused);
  const assessed = previous?.choices.map((c) => c.id) ?? [];
  const prior = new Set(assessed);
  const incoming = new Set(raw.map((m) => normalizeSeed(m.keyword)));
  const available = topics.filter((topic) => {
    if (prior.has(topic.id) || active.has(topic.id)) return true;
    if (
      stage === "rank" ||
      !queue.backlogRoom ||
      known.covers(primaryTerm(topic))
    )
      return false;
    if (directDemand(topic) || stage === "suggestions" || savedOnly)
      return true;
    return incoming.has(normalizeSeed(primaryTerm(topic)));
  });
  const selected = researchTopics(available, queue, rating, assessed, stage);
  const ceiling = authority(rating);
  const demand = raw.filter(
    (m) => pageTypeOf(m.keyword) !== "self-promo" && (m.volume ?? 0) >= 10,
  );
  const screen: ResearchScreen = {
    stage,
    ceiling,
    needed: queue.backlogRoom,
    visible: Math.max(1, queue.room),
    existing,
    destinations: queue.rows.flatMap((r) =>
      r.active && r.destination ? [r.destination] : [],
    ),
    direct: selected
      .filter((t) => active.has(t.id) || directDemand(t))
      .map((t) => t.id),
    refused,
    batches: previous?.batches ?? 0,
    widerBatches: previous?.widerBatches ?? 0,
    demand: {
      measured: raw.length,
      withDemand: demand.length,
      tooDifficult: demand.filter(
        (m) => m.difficulty === null || m.difficulty > ceiling + 5,
      ).length,
      strictKept: demand.filter(
        (m) =>
          m.volume! >= 50 && m.difficulty !== null && m.difficulty <= ceiling,
      ).length,
    },
  };
  return { topics: selected, screen, rating };
}

export function admittedCount(
  screen: ResearchScreen,
  choices: TopicDecision[],
) {
  const pages = new Set(screen.destinations);
  const existing = new Set(screen.existing);
  let count = 0;
  for (const choice of choices) {
    if (
      existing.has(choice.id) ||
      !passesJudge(choice) ||
      !choice.url ||
      !choice.quote ||
      !choice.outline.length
    )
      continue;
    if (choice.action === "create") count++;
    else if (
      (choice.action === "improve" || choice.action === "refresh") &&
      !pages.has(choice.url)
    ) {
      count++;
      pages.add(choice.url);
    }
  }
  return count;
}

export function nextReview(
  screen: ResearchScreen,
  pending: Opportunity[],
  choices: TopicDecision[],
  batches: number,
  widerBatches: number,
) {
  const direct = new Set(screen.direct);
  const stage = screen.stage;
  if (!screen.needed || stage === "rank") return [];
  const external = pending.filter((t) => direct.has(t.id));
  if (external.length) return external;
  const passed = admittedCount(screen, choices);
  if (passed >= screen.needed || batches >= 9) return [];
  if (stage === "wider" || stage === "finish") {
    if (
      passed >= screen.visible ||
      widerBatches >= 3 ||
      (stage === "wider" && widerBatches > screen.widerBatches)
    )
      return [];
    return pending;
  }
  if (batches >= (stage === "suggestions" ? 6 : 3)) return [];
  const first = pending[0];
  if (!first) return [];
  const rung = level(first, screen.ceiling);
  if (rung > 1 && (stage !== "suggestions" || passed >= screen.visible))
    return [];
  return pending.filter((t) => level(t, screen.ceiling) === rung);
}
