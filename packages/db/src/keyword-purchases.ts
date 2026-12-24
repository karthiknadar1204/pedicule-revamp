import type { planKeywords } from "./keyword-planner";
import type { KeywordRun, KeywordStep } from "./keyword-schema";
import { normalizeSeed, seedConcept, validSeed } from "./keyword-seeds";

type Stage = NonNullable<KeywordStep["researchStage"]>;
type ResearchOrder = {
  runs: readonly KeywordRun[];
  cycleRunIds: readonly string[];
  language: string;
  domain: string;
  now: number;
  plan: ReturnType<typeof planKeywords>;
  shortlist: readonly string[];
  room: number;
  needed: number;
  widerBackoff?: boolean;
  focus?: string | null;
};

const day = 86_400_000;
const runLimit = 300_000;
export const widerStop = 250_000;
const snapshotMicros = 6000;
const labsMicros = (rows: number) => 12_000 + 120 * rows;
const suggestionsMicros = labsMicros(100);

function order(stage: Stage | "done", steps: KeywordStep[]) {
  return {
    stage,
    steps,
    tasks: steps.length,
    estimateMicros: steps.reduce((total, s) => total + s.estimate, 0),
    rankDepth: stage === "rank" ? 10 : null,
    confirmation: false,
    cached: 0,
  };
}

export function nextKeywordWork({
  runs,
  cycleRunIds,
  language,
  domain,
  now,
  plan,
  shortlist,
  room,
  needed,
  widerBackoff,
  focus,
}: ResearchOrder) {
  const current = runs
    .filter((r) => cycleRunIds.includes(r.id) && r.domain === domain)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const issued = current.flatMap((r) => r.steps);
  const spent = current.reduce((sum, r) => sum + r.spentMicros, 0);
  const remaining = runLimit - spent;
  const done = order("done", []);
  if (
    !domain ||
    current.length !== new Set(cycleRunIds).size ||
    current.some((r) => !["complete", "partial"].includes(r.status)) ||
    remaining <= 0 ||
    issued.some((s) => s.operation === "snapshot")
  )
    return done;
  const has = (stage: Stage) => issued.some((s) => s.researchStage === stage);
  const recent = runs.filter(
    (r) =>
      r.domain === domain &&
      now >= r.createdAt.getTime() &&
      now - r.createdAt.getTime() < 30 * day,
  );
  const successful = recent.flatMap((r) =>
    r.steps.filter(
      (s) =>
        (s.language ?? "en") === language &&
        s.receipts[0]?.status === "complete",
    ),
  );
  function step(
    stage: Stage,
    operation: KeywordStep["operation"],
    keywords: string[],
    estimate: number,
  ): KeywordStep {
    return {
      operation,
      researchStage: stage,
      language,
      keywords,
      estimate,
      receipts: [],
    };
  }
  const short = room > 0 && needed > 0;
  if (
    short &&
    !issued.length &&
    plan.phase !== "pivot" &&
    (plan.seeds.length || plan.expand.length)
  ) {
    const words = plan.seeds.map((s) => s.keyword);
    const steps = words.length
      ? [step("overview", "overview", words, labsMicros(words.length))]
      : [];
    if (
      !successful.some(
        (s) => s.operation === "domain" && s.keywords[0] === domain,
      )
    )
      steps.push(step("overview", "domain", [domain], 24_036));
    if (steps.length) return order("overview", steps);
  }
  if (short) {
    const attempts = issued.filter((s) => s.operation === "difficulty");
    const asked = attempts.flatMap((s) => s.keywords);
    const barren =
      asked.length >= 20 &&
      !attempts.some((s) =>
        s.receipts.some((r) => r.metrics?.some((m) => m.difficulty !== null)),
      );
    const last = current.at(-1);
    const pool = last?.steps.filter(
      (s) => s.operation === "overview" || s.operation === "suggestions",
    );
    const fresh = new Set(
      pool?.flatMap((s) =>
        s.receipts.flatMap(
          (r) => r.metrics?.map((m) => normalizeSeed(m.keyword)) ?? [],
        ),
      ),
    );
    const floor = has("suggestions") || has("wider") ? 10 : 50;
    const recover = plan.recover
      .filter(
        (m) =>
          m.volume! >= floor &&
          !asked.includes(m.keyword) &&
          fresh.has(m.keyword),
      )
      .slice(
        0,
        Math.max(0, Math.min(200, Math.floor((remaining - 12_000) / 120))),
      )
      .map((m) => m.keyword);
    if (!barren && recover.length)
      return order("difficulty", [
        step("difficulty", "difficulty", recover, labsMicros(recover.length)),
      ]);
    const primary = !has("suggestions") && plan.phase !== "pivot";
    const stage = primary ? "suggestions" : "wider";
    const limit = primary
      ? Math.min(8, 2 + needed)
      : Math.min(
          3,
          (widerBackoff ? 3 : 10) -
            issued.filter((s) => s.researchStage === "wider").length,
        );
    const seeds = [...(primary ? plan.expand : plan.wider)];
    if (focus) {
      const index = seeds.indexOf(normalizeSeed(focus));
      if (index > 0) seeds.unshift(...seeds.splice(index, 1));
    }
    const widerCapacity =
      spent >= widerStop
        ? 0
        : Math.floor((remaining - (barren ? 0 : 50_000)) / 30_000);
    const capacity = Math.max(
      0,
      Math.min(
        limit,
        primary ? Math.floor(remaining / suggestionsMicros) : widerCapacity,
      ),
    );
    const purchased = new Set(
      [...successful, ...issued]
        .filter((s) => s.operation === "suggestions")
        .map((s) => seedConcept(s.keywords[0]!, language)),
    );
    const candidates = seeds
      .filter((k) => !purchased.has(seedConcept(k, language)))
      .slice(0, capacity);
    if (candidates.length)
      return order(
        stage,
        candidates.map((k) =>
          step(stage, "suggestions", [k], suggestionsMicros),
        ),
      );
  }
  if (spent >= widerStop) return done;
  const accepted = [...new Set(shortlist.map(normalizeSeed))].filter(validSeed);
  if (accepted.length < 2) return done;
  const cached = new Set<string>();
  for (const run of recent) {
    if (now - run.createdAt.getTime() >= 7 * day) continue;
    for (const step of run.steps) {
      if (
        (step.language ?? "en") !== language ||
        !["snapshot", "rank"].includes(step.operation)
      )
        continue;
      for (const [i, key] of step.keywords.entries())
        if (
          step.receipts[i]?.status === "complete" &&
          step.receipts[i]?.results
        )
          cached.add(normalizeSeed(key));
    }
  }
  const snapshots = accepted
    .slice(0, 12)
    .filter((k) => !cached.has(k))
    .slice(0, Math.floor(remaining / snapshotMicros));
  if (!snapshots.length) return done;
  return order(
    "rank",
    snapshots.map((k) => ({
      ...step("rank", "snapshot", [k], snapshotMicros),
      depth: 10,
    })),
  );
}
