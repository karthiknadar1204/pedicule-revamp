import type { KeywordMetric, KeywordResearch } from "@repo/contracts";
import type { KeywordRun } from "./keyword-schema";
import { normalizeSeed, seedTerms, validSeed } from "./keyword-seeds";
import { authority } from "./keyword-authority";
import { rankSchedule } from "./rank-tracking";

type Seed = KeywordResearch["seeds"][number];
type Metric = Pick<KeywordMetric, "intent" | "volume" | "difficulty">;
type Thresholds = { minVolume: number; maxDifficulty: number };
type Planning = {
  runs: readonly KeywordRun[];
  seeds: readonly Seed[];
  proposed: readonly string[];
  approved: readonly string[];
  excluded: readonly string[];
  now: number;
  language: string;
  phase: "propose" | "expand" | "pivot";
};

const day = 86_400_000;
const rounds = { overview: 30, expand: 3, rank: 6 };

function opportunity(metric: Metric) {
  return (metric.volume ?? 0) * (1 - (metric.difficulty ?? 100) / 100);
}

function relevant({ intent }: Metric) {
  return (
    intent === null ||
    ["informational", "commercial"].includes(intent.toLowerCase())
  );
}

function eligible(metric: Metric, { minVolume, maxDifficulty }: Thresholds) {
  return (
    relevant(metric) &&
    metric.volume !== null &&
    metric.volume >= minVolume &&
    metric.difficulty !== null &&
    metric.difficulty <= maxDifficulty
  );
}

export function keywordThresholds(
  metrics: readonly Metric[],
  rating: number | null,
): Thresholds {
  const ceiling = authority(rating);
  const ordinary = { minVolume: 50, maxDifficulty: ceiling };
  if (metrics.some((m) => eligible(m, ordinary))) return ordinary;
  const wider = { minVolume: 20, maxDifficulty: ceiling + 5 };
  return metrics.some((m) => eligible(m, wider))
    ? wider
    : { ...wider, minVolume: 10 };
}

function excludedTerms(excluded: readonly string[], language: string) {
  const lowFit = [...new Set(excluded.map(normalizeSeed))].map(
    (keyword) => new Set(seedTerms(keyword, language)),
  );
  return lowFit;
}

export function matchingThresholds(
  metrics: readonly (Metric & { keyword: string })[],
  rating: number | null,
  excluded: readonly string[],
  language: string,
) {
  const lowFit = excludedTerms(excluded, language);
  return keywordThresholds(
    metrics.filter(
      (m) => !overlaps(new Set(seedTerms(m.keyword, language)), lowFit),
    ),
    rating,
  );
}

function history(
  runs: KeywordRun[],
  now: number,
  language: string,
  lowFit: Set<string>[],
) {
  const metrics = new Map<string, KeywordMetric>();
  const expansions = new Map<string, Set<string>>();
  const previous = new Set<string>();
  const questions = new Set<string>();
  let rating: number | null = null;
  for (const run of runs) {
    const age = now - run.createdAt.getTime();
    if (
      age >= 30 * day ||
      age < 0 ||
      !["complete", "partial"].includes(run.status)
    )
      continue;
    for (const step of run.steps) {
      if ((step.language ?? "en") !== language) continue;
      if (step.operation === "rank") {
        if (age < 7 * day)
          for (const receipt of step.receipts) {
            if (receipt.status !== "complete") continue;
            for (const text of [
              ...(receipt.peopleAlsoAsk ?? []),
              ...(receipt.relatedSearches ?? []),
            ])
              questions.add(text.replace(/[?？؟]+$/u, ""));
          }
        continue;
      }
      const receipt = step.receipts[0];
      if (receipt?.status !== "complete") continue;
      rating ??= receipt.strength?.rating ?? null;
      const source = step.keywords[0];
      let group: Set<string> | undefined;
      if (
        source &&
        (step.operation === "ideas" || step.operation === "related")
      ) {
        const seed = normalizeSeed(source);
        group = expansions.get(seed) ?? new Set();
        expansions.set(seed, group);
      }
      if (step.operation === "overview")
        for (const word of step.keywords) previous.add(normalizeSeed(word));
      for (const metric of receipt.metrics ?? []) {
        const keyword = normalizeSeed(metric.keyword);
        if (!validSeed(keyword)) continue;
        group?.add(keyword);
        const known = metrics.get(keyword);
        if (!known || (known.difficulty === null && metric.difficulty !== null))
          metrics.set(keyword, { ...metric, keyword });
      }
    }
  }
  const suitable = [...metrics.values()].filter(
    (m) => !overlaps(new Set(seedTerms(m.keyword, language)), lowFit),
  );
  const limits = keywordThresholds(suitable, rating);
  const recover = suitable
    .filter(
      (m) =>
        relevant(m) &&
        m.difficulty === null &&
        (m.volume ?? 0) >= 10 &&
        !previous.has(m.keyword),
    )
    .sort((a, b) => b.volume! - a.volume!);
  const viable = new Set(recover.map((m) => m.keyword));
  const widest = { minVolume: 10, maxDifficulty: authority(rating) + 5 };
  for (const metric of suitable)
    if (eligible(metric, widest)) viable.add(metric.keyword);
  const exhausted = [...expansions]
    .filter(([, terms]) => ![...terms].some((keyword) => viable.has(keyword)))
    .map(([seed]) => seed);
  const qualified = suitable
    .filter((m) => eligible(m, limits))
    .sort(
      (a, b) =>
        opportunity(b) - opportunity(a) || a.keyword.localeCompare(b.keyword),
    )
    .map((m) => m.keyword);
  return {
    metrics,
    expansions,
    previous,
    questions,
    recover,
    exhausted,
    qualified,
    limits,
  };
}

function balance(seeds: Seed[]) {
  const groups = new Map<string, Seed[]>();
  for (const seed of seeds) {
    const group = groups.get(seed.source) ?? [];
    group.push(seed);
    groups.set(seed.source, group);
  }
  const ordered: Seed[] = [];
  for (let i = 0; ordered.length < seeds.length; i++)
    for (const group of groups.values()) {
      const item = group[i];
      if (item) ordered.push(item);
    }
  return ordered;
}

function overlaps(terms: Set<string>, groups: Set<string>[]) {
  return groups.some((other) => {
    const common = [...terms].filter((t) => other.has(t)).length;
    return common / (terms.size + other.size - common) >= 0.6;
  });
}

function distinct(seeds: Seed[], language: string, limit: number) {
  const result: string[] = [];
  const groups: Set<string>[] = [];
  for (const { keyword } of seeds) {
    const terms = new Set(seedTerms(keyword, language));
    if (overlaps(terms, groups)) continue;
    result.push(keyword);
    groups.push(terms);
    if (result.length === limit) break;
  }
  return result;
}

export function planKeywords({
  runs,
  seeds,
  proposed,
  approved,
  excluded,
  now,
  language,
  phase,
}: Planning) {
  const lowFit = excludedTerms(excluded, language);
  const recent = [...runs].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );
  const {
    metrics,
    expansions,
    previous,
    questions,
    recover,
    exhausted,
    qualified,
    limits,
  } = history(recent, now, language, lowFit);
  const blocked = [
    ...lowFit,
    ...(phase === "pivot" ? [...expansions.keys()] : exhausted).map(
      (k) => new Set(seedTerms(k, language)),
    ),
  ];
  const vetted = new Set([...proposed, ...approved].map(normalizeSeed));
  const availableKeyword = (keyword: string) =>
    vetted.has(keyword) &&
    !overlaps(new Set(seedTerms(keyword, language)), blocked);
  const pool = new Map<string, Seed>();
  function add(text: string, source: string, track: boolean) {
    const keyword = normalizeSeed(text);
    if (!validSeed(keyword)) return;
    const current = pool.get(keyword);
    if (current) {
      current.track ||= track;
      return;
    }
    pool.set(keyword, { keyword, source, track });
  }
  for (const word of proposed) add(word, "Audience research", false);
  for (const seed of seeds) add(seed.keyword, seed.source, seed.track);
  for (const text of questions) add(text, "Search result", false);
  for (const word of qualified) add(word, "Measured demand", true);
  for (const word of previous)
    if (!metrics.has(word)) add(word, "Prior research", false);

  const candidates = [...pool.values()].filter((s) =>
    availableKeyword(s.keyword),
  );
  const measured = qualified
    .filter(availableKeyword)
    .map((keyword) => pool.get(keyword)!);
  const fresh = balance(
    candidates.filter(
      (s) => !previous.has(s.keyword) && !metrics.has(s.keyword),
    ),
  );
  const prior = candidates.filter(
    (s) => previous.has(s.keyword) && !metrics.has(s.keyword),
  );
  const available =
    phase === "expand"
      ? [...measured, ...fresh, ...prior]
      : [...fresh, ...measured, ...prior];
  const expand = distinct(
    available.filter((s) => !expansions.has(s.keyword)),
    language,
    rounds.expand,
  );
  const rankable = [
    ...measured,
    ...balance(candidates.filter((s) => s.track && !metrics.has(s.keyword))),
    ...fresh.filter(
      (s) => s.source === "Audience research" || s.source === "Search result",
    ),
  ];
  const tracked = [...new Set(rankable)].map((s) => ({ ...s, track: true }));
  const due = new Set(rankSchedule(recent, tracked, now, language).due);
  const ranks = distinct(
    tracked.filter((s) => due.has(s.keyword)),
    language,
    rounds.rank,
  );
  const selected = new Map<string, Seed>();
  for (const keyword of [...expand, ...ranks])
    selected.set(keyword, pool.get(keyword)!);
  for (const { keyword } of recover
    .filter((m) => availableKeyword(m.keyword))
    .slice(0, rounds.rank))
    selected.set(keyword, {
      keyword,
      source: "Difficulty check",
      track: false,
    });
  for (const seed of fresh) selected.set(seed.keyword, seed);
  return {
    seeds: [...selected.values()]
      .slice(0, rounds.overview)
      .map((seed) => ({ ...seed, track: ranks.includes(seed.keyword) })),
    expand,
    exhausted,
    measured: [...metrics.keys()],
    qualified,
    ...limits,
  };
}
