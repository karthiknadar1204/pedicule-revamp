import type { ReportRecord, Trend } from "./reports";

const minimumQuestions = 5;
const bootstrapSamples = 2000;

function points(change: number) {
  return Number((change * 100).toFixed(10));
}

function pairedInterval95(differences: number[]): [number, number] {
  const estimates = [];
  let seed = 202612;
  for (let i = 0; i < bootstrapSamples; i++) {
    let sum = 0;
    for (let j = 0; j < differences.length; j++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const index = Math.floor(((seed >>> 0) / 2 ** 32) * differences.length);
      sum += differences[index]!;
    }
    estimates.push(sum / differences.length);
  }
  estimates.sort((a, b) => a - b);
  return [
    points(estimates[Math.floor(estimates.length * 0.025)]!),
    points(estimates[Math.floor(estimates.length * 0.975)]!),
  ];
}

export function comparisonSettings(r: ReportRecord) {
  return {
    wording: r.question,
    supplier: r.supplier,
    model: r.model,
    search: r.search,
    ownership: JSON.stringify([r.company, r.ownership, r.targetUrl]),
    rivals: JSON.stringify([...r.rivals].sort()),
    catalog: r.catalog,
    analysis: r.rule,
    access: JSON.stringify([r.target, r.channel, r.assistant, r.login]),
    capability: r.capabilityVersion,
    buyer: r.buyerId,
    product: r.productId,
    topic: r.topicId,
    market: r.market,
    language: r.language,
    cohort: JSON.stringify([r.kind, r.track, r.journey]),
    revision: r.revision,
  };
}

type Side = "previous" | "current";
type Count = { hits: number; answers: number };
type Pair = Record<Side, Count> & {
  settings: ReturnType<typeof comparisonSettings>;
};

function mismatch(pair: Pair, group: Pair[], other: Side) {
  let comparable = group.filter((p) => p[other].answers > 0);
  if (!comparable.length) return "unmatched";
  for (const key of Object.keys(pair.settings) as (keyof Pair["settings"])[]) {
    comparable = comparable.filter(
      (p) => p.settings[key] === pair.settings[key],
    );
    if (!comparable.length) return key;
  }
  throw new Error("Matching questions were assigned to different groups");
}

export function comparePeriods(
  previous: readonly ReportRecord[],
  current: readonly ReportRecord[],
): Trend {
  const reasons: Record<string, number> = {};
  const groups = new Map<string, Map<string, Pair>>();
  function exclude(reason: string, count: number) {
    reasons[reason] = (reasons[reason] ?? 0) + count;
  }
  function add(rows: readonly ReportRecord[], period: Side) {
    for (const row of rows) {
      if (!row.answered) {
        exclude("ineligible", 1);
        continue;
      }
      const group = groups.get(row.promptId) ?? new Map<string, Pair>();
      const settings = comparisonSettings(row);
      const key = JSON.stringify(settings);
      const pair = group.get(key) ?? {
        settings,
        previous: { hits: 0, answers: 0 },
        current: { hits: 0, answers: 0 },
      };
      pair[period].answers++;
      pair[period].hits += Number(row.mentions > 0);
      group.set(key, pair);
      groups.set(row.promptId, group);
    }
  }
  add(previous, "previous");
  add(current, "current");

  let previousCount = 0;
  let currentCount = 0;
  let before = 0;
  let after = 0;
  const differences: number[] = [];
  for (const id of [...groups.keys()].sort()) {
    const group = groups.get(id)!;
    const pairs = [...group.values()];
    let matches = 0;
    let oldRate = 0;
    let newRate = 0;
    for (const pair of pairs) {
      const { previous: a, current: b } = pair;
      if (!a.answers || !b.answers) {
        const missing = a.answers ? "current" : "previous";
        exclude(mismatch(pair, pairs, missing), a.answers + b.answers);
        continue;
      }
      oldRate += a.hits / a.answers;
      newRate += b.hits / b.answers;
      previousCount += a.answers;
      currentCount += b.answers;
      matches++;
    }
    if (!matches) continue;
    before += oldRate / matches;
    after += newRate / matches;
    differences.push((newRate - oldRate) / matches);
  }
  const matchedQuestions = differences.length;
  const insufficient = matchedQuestions < minimumQuestions;
  return {
    previous: matchedQuestions ? before / matchedQuestions : null,
    current: matchedQuestions ? after / matchedQuestions : null,
    changePoints: matchedQuestions
      ? points((after - before) / matchedQuestions)
      : null,
    interval: insufficient ? null : pairedInterval95(differences),
    matchedQuestions,
    previousCount,
    currentCount,
    excludedPrevious: previous.length - previousCount,
    excludedCurrent: current.length - currentCount,
    insufficient,
    reasons,
  };
}
