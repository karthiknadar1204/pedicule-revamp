import type { KeywordMetric, KeywordResearch } from "@repo/contracts";
import type { KeywordRun } from "./keyword-schema";
import {
  normalizeSeed,
  seedTerms,
  seedSubject,
  seedConcept,
  validSeed,
} from "./keyword-seeds";
import { authority } from "./keyword-authority";
import { pageTypeOf, researchValue } from "./idea-rules";

type Seed = KeywordResearch["seeds"][number];
type Metric = Pick<KeywordMetric, "intent" | "volume" | "difficulty">;
type Thresholds = { minVolume: number; maxDifficulty: number };
type Planning = {
  room: number;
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
  room: number,
): Thresholds {
  const ceiling = authority(rating);
  const ordinary = { minVolume: 50, maxDifficulty: ceiling };
  const enough = (limits: Thresholds) =>
    metrics.filter((m) => eligible(m, limits)).length >= Math.max(1, room);
  if (enough(ordinary)) return ordinary;
  const wider = { minVolume: 20, maxDifficulty: ceiling + 5 };
  return enough(wider) ? wider : { ...wider, minVolume: 10 };
}

export function recoveryCache(
  runs: readonly KeywordRun[],
  language: string,
  now: number,
) {
  const difficulties = new Map<string, number | null>();
  for (const run of runs) {
    const age = now - run.createdAt.getTime();
    if (age < 0 || age >= 30 * day) continue;
    for (const step of run.steps) {
      const receipt = step.receipts[0];
      if (
        !["suggestions", "difficulty", "overview", "related", "ideas"].includes(
          step.operation,
        ) ||
        (step.language ?? "en") !== language ||
        receipt?.status !== "complete"
      )
        continue;
      for (const metric of receipt.metrics ?? []) {
        const key = normalizeSeed(metric.keyword);
        if (metric.difficulty !== null && difficulties.get(key) == null)
          difficulties.set(key, metric.difficulty);
      }
      if (step.operation === "difficulty")
        for (const raw of step.keywords) {
          const key = normalizeSeed(raw);
          if (!difficulties.has(key)) difficulties.set(key, null);
        }
    }
  }
  return difficulties;
}

function history(
  runs: KeywordRun[],
  now: number,
  language: string,
  rejected: (key: string) => boolean,
  approved: Set<string>,
  room: number,
) {
  const metrics = new Map<string, KeywordMetric>();
  const difficulty = recoveryCache(runs, language, now);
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
      if (
        (step.language ?? "en") !== language ||
        step.operation === "difficulty"
      )
        continue;
      if (step.operation === "rank" || step.operation === "snapshot") {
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
        ["suggestions", "ideas", "related"].includes(step.operation)
      ) {
        const seed = normalizeSeed(source);
        group = expansions.get(seed) ?? new Set();
        expansions.set(seed, group);
      }
      if (step.operation === "overview")
        for (const word of step.keywords) {
          const key = normalizeSeed(word);
          previous.add(key);
          const subject = step.seedGroups?.[key];
          if (!subject) continue;
          const label = normalizeSeed(subject);
          const words = expansions.get(label) ?? new Set<string>();
          words.add(key);
          expansions.set(label, words);
        }
      for (const metric of receipt.metrics ?? []) {
        const keyword = normalizeSeed(metric.keyword);
        if (!validSeed(keyword)) continue;
        group?.add(keyword);
        const known = metrics.get(keyword);
        const kd = metric.difficulty ?? difficulty.get(keyword) ?? null;
        if (!known || (known.difficulty === null && kd !== null))
          metrics.set(keyword, { ...metric, keyword, difficulty: kd });
      }
    }
  }
  const suitable = [...metrics.values()].filter((m) => !rejected(m.keyword));
  const limits = keywordThresholds(suitable, rating, room);
  const recover = suitable
    .filter(
      (m) =>
        relevant(m) &&
        m.difficulty === null &&
        (m.volume ?? 0) >= 10 &&
        !difficulty.has(m.keyword),
    )
    .sort((a, b) => b.volume! - a.volume!);
  const viable = new Set(recover.map((m) => m.keyword));
  const widest = { minVolume: 10, maxDifficulty: authority(rating) + 5 };
  for (const metric of suitable)
    if (eligible(metric, widest) && !approved.has(metric.keyword))
      viable.add(metric.keyword);
  const exhausted = [...expansions]
    .filter(([, terms]) => ![...terms].some((keyword) => viable.has(keyword)))
    .map(([seed]) => seed);
  const qualified = suitable
    .filter((m) => eligible(m, limits))
    .sort(
      (a, b) =>
        researchValue(b) - researchValue(a) ||
        a.keyword.localeCompare(b.keyword),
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
  room,
  runs,
  seeds,
  proposed,
  approved,
  excluded,
  now,
  language,
  phase,
}: Planning) {
  const positive = new Set(approved.map(normalizeSeed));
  const negative = new Set(excluded.map(normalizeSeed));
  const lowFit = [...negative].map((k) => new Set(seedTerms(k, language)));
  const concept = (keyword: string) => seedConcept(keyword, language);
  const rejectedSubjects = new Set([...negative].map(concept));
  function rejected(keyword: string) {
    if (pageTypeOf(keyword) === "self-promo" || negative.has(keyword))
      return true;
    if (positive.has(keyword)) return rejectedSubjects.has(concept(keyword));
    return overlaps(new Set(seedTerms(keyword, language)), lowFit);
  }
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
  } = history(recent, now, language, rejected, positive, room);
  const blocked = new Set(
    (phase === "pivot" ? [...expansions.keys()] : exhausted).map(concept),
  );
  const proposedKeys = new Set(proposed.map(normalizeSeed));
  const pool = new Map<string, Seed>();
  function add(text: string, source: string) {
    const keyword = normalizeSeed(text);
    if (
      !validSeed(keyword) ||
      pool.has(keyword) ||
      rejected(keyword) ||
      (!positive.has(keyword) && !proposedKeys.has(keyword)) ||
      blocked.has(concept(keyword))
    )
      return;
    pool.set(keyword, { keyword, source, track: false });
  }
  for (const word of proposed) add(word, "Audience research");
  for (const seed of seeds) add(seed.keyword, seed.source);
  for (const text of questions) add(text, "Search result");
  for (const word of qualified) add(word, "Measured demand");
  for (const word of previous)
    if (!metrics.has(word)) add(word, "Prior research");
  const candidates = [...pool.values()];
  const investigated = [...new Set([...metrics.keys(), ...previous])];
  const seen = new Set(investigated.map(concept));
  const fresh = balance(
    candidates.filter((s) => {
      const key = concept(s.keyword);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  );
  const measured = qualified.flatMap((k) => pool.get(k) ?? []);
  const prior = candidates.filter(
    (s) => previous.has(s.keyword) && !metrics.has(s.keyword),
  );
  const available =
    phase === "expand"
      ? [...measured, ...fresh, ...prior]
      : [...fresh, ...measured, ...prior];
  const sources = new Set([
    "Tracked query",
    "Profile category",
    "Approved guide",
    "Home heading",
    "Search Console",
  ]);
  const tracked = new Map<string, Seed>();
  const volume = (s: Seed) => metrics.get(s.keyword)?.volume ?? -1;
  const trackedQueries = seeds
    .filter((s) => s.source === "Tracked query")
    .sort((a, b) => volume(b) - volume(a));
  for (const seed of trackedQueries) {
    const subject = seedSubject(seed.keyword, language).split(" ")[0];
    if (!subject || tracked.has(subject) || rejected(seed.keyword)) continue;
    tracked.set(subject, seed);
    if (tracked.size === 5) break;
  }
  const prioritized = [
    ...seeds.filter((s) => s.source === "Search Console").slice(0, 3),
    ...tracked.values(),
    ...seeds.filter(
      (s) => s.source !== "Search Console" && s.source !== "Tracked query",
    ),
  ];
  const primary = prioritized.filter(
    (s) =>
      sources.has(s.source) &&
      validSeed(s.keyword) &&
      !rejected(s.keyword) &&
      s.keyword.split(" ").length <= 6,
  );
  const expanded = new Set(
    [...expansions.keys()].flatMap((k) => [
      concept(k),
      normalizeSeed(k).replaceAll(" ", ""),
    ]),
  );
  function choices(rows: Seed[], limit: number) {
    const variants = new Set(expanded);
    const unused = rows.filter((s) => {
      const key = concept(s.keyword);
      const compact = normalizeSeed(s.keyword).replaceAll(" ", "");
      if (
        !key ||
        variants.has(key) ||
        variants.has(compact) ||
        s.keyword.split(" ").length > 6
      )
        return false;
      variants.add(key);
      variants.add(compact);
      return true;
    });
    return distinct(unused, language, limit);
  }
  const trusted = choices(primary, 8);
  const expand = trusted.length ? trusted : choices(available, 8);
  return {
    metrics: [...metrics.values()],
    phase,
    seeds: fresh
      .filter((s) => phase !== "propose" || proposedKeys.has(s.keyword))
      .slice(0, 30),
    expand,
    wider: choices(
      candidates.filter((s) => proposedKeys.has(s.keyword)),
      10,
    ),
    recover,
    exhausted,
    measured: [...metrics.keys()],
    investigated,
    qualified,
    ...limits,
  };
}
