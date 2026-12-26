import type { KeywordResponse } from "@repo/contracts";
import {
  normalizeKeyword,
  seedKey,
  type Candidate,
  type JudgedCandidate,
} from "./research-choices-math";

export type BackoffState = {
  recent_added: number[];
  research_backoff_until: string | null;
};

export const researchPolicy = {
  default: {
    proposals: 30,
    initialBatches: 3,
    batches: 9,
    seedsPerRound: 8,
    widerSeeds: 10,
    snapshots: 12,
  },
  v2: {
    proposals: 150,
    initialBatches: 5,
    batches: 15,
    seedsPerRound: 3,
    widerSeeds: 3,
    snapshots: 6,
  },
};
export const reservedBatches = 3;
export const batchSize = 10;
export const stopMicros = 250_000;
const dayMs = 86_400_000;
const communityDomains = new Set([
  "reddit.com",
  "quora.com",
  "stackexchange.com",
  "stackoverflow.com",
  "news.ycombinator.com",
  "facebook.com",
  "medium.com",
  "substack.com",
  "dev.to",
  "hashnode.dev",
  "github.io",
  "wordpress.com",
  "blogspot.com",
  "tumblr.com",
  "pinterest.com",
]);

function emptyRuns({ recent_added: [last, before] }: BackoffState) {
  return last === 0 && before === 0;
}
function waiting(state: BackoffState, now: Date) {
  return Boolean(
    state.research_backoff_until &&
    Date.parse(state.research_backoff_until) > now.getTime(),
  );
}

export function nextBackoffState(
  state: BackoffState,
  added: number,
  now: Date,
): BackoffState {
  const recent_added = [added, ...state.recent_added].slice(0, 2);
  const empty = recent_added[0] === 0 && recent_added[1] === 0;
  const resume = waiting(state, now)
    ? state.research_backoff_until
    : new Date(now.getTime() + 6.5 * dayMs).toISOString();
  return { recent_added, research_backoff_until: empty ? resume : null };
}

export function widerAllowance(state: BackoffState, now: Date) {
  if (!emptyRuns(state)) return 20;
  return waiting(state, now) ? 0 : 6;
}

export function widerBatchSize(
  remaining: number,
  callsLeft: number,
  spentMicros: number,
  barren: boolean,
) {
  if (spentMicros >= stopMicros) return 0;
  const reserve = barren ? 0 : 50_000;
  const affordable = Math.floor(
    (300_000 - reserve - spentMicros) / (2 * 15_000),
  );
  return Math.min(3, Math.floor(callsLeft / 2), affordable, remaining);
}

export function canExpandTopic(
  indexedCount: number,
  rejected: number,
  strictCount: number,
) {
  return indexedCount >= 5 && rejected >= Math.max(10, strictCount);
}

export function prioritizedSeeds(
  seeds: string[],
  openPillar: string | null,
  needed: number,
) {
  const first = seeds.findIndex((seed) => seedKey(seed) === openPillar);
  const ordered = [...seeds];
  if (first > 0) ordered.unshift(...ordered.splice(first, 1));
  return ordered.slice(0, Math.min(8, 2 + needed));
}

export function fillDifficulty(
  rows: Candidate[],
  scores: Map<string, number | null>,
) {
  return rows.map((row) => {
    if (row.kd !== null) return row;
    const kd = scores.get(normalizeKeyword(row.keyword));
    return typeof kd === "number" ? { ...row, kd } : row;
  });
}

export type Judged = Candidate & JudgedCandidate;
export type SerpWeakness = {
  score: number;
  old: number;
  forums: number;
  aiOverview: boolean;
};
export type RankedCandidate = Judged & {
  cluster: string | null;
  serp: SerpWeakness | null;
  worth: number;
  rank: number;
};

function community(domain: string | null) {
  if (!domain) return false;
  const labels = domain.toLowerCase().split(".");
  return labels.some((_, i) => communityDomains.has(labels.slice(i).join(".")));
}

export function weaknessOf(
  snapshot: Pick<KeywordResponse, "results" | "aiOverview" | "forumBlocks">,
  intent: string | null,
  now: Date,
): SerpWeakness {
  const aiOverview = snapshot.aiOverview === true;
  let forums = snapshot.forumBlocks ?? 0;
  let old = 0;
  for (const row of snapshot.results ?? []) {
    if (row.position > 10) continue;
    if (community(row.domain)) forums++;
    const published = row.publishedAt
      ?.replace(" +00:00", "Z")
      .replace(" ", "T");
    if (published && now.getTime() - Date.parse(published) > 730 * dayMs) old++;
  }
  const penalty = aiOverview && intent === "informational" ? 2 : 0;
  return {
    score: 2 * Math.min(forums, 2) + Math.min(old, 3) - penalty,
    forums,
    old,
    aiOverview,
  };
}

export function snapshotShortlist(
  passed: Judged[],
  spentMicros: number,
  needed: number,
  v2: boolean,
) {
  if (passed.length < 2 || spentMicros >= stopMicros) return [];
  const { snapshots } = researchPolicy[v2 ? "v2" : "default"];
  return passed.slice(0, Math.min(needed + 4, snapshots));
}

export function rankCandidates(
  passed: Judged[],
  clusters: Map<string, string>,
  scores: Map<string, SerpWeakness>,
  openPillar: string | null,
): RankedCandidate[] {
  const priority = (cluster: string | null) =>
    Number(Boolean(openPillar) && cluster === openPillar);
  return passed
    .map((candidate) => {
      const cluster = clusters.get(candidate.keyword) ?? null;
      const serp = scores.get(candidate.keyword) ?? null;
      const worth =
        1.5 * Math.log10(Math.max(10, candidate.volume)) + (serp?.score ?? 0);
      return { ...candidate, cluster, serp, worth };
    })
    .sort(
      (a, b) => priority(b.cluster) - priority(a.cluster) || b.worth - a.worth,
    )
    .map((row, rank) => ({ ...row, rank }));
}
