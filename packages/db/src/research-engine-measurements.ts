import type { KeywordResponse } from "@repo/contracts";
import { ResearchPaused } from "./research-pause";
import {
  filterCandidates,
  kdRecoveryKeys,
  normalizeKeyword,
  type Candidate,
  type FilterContext,
} from "./research-choices-math";
import {
  fillDifficulty,
  weaknessOf,
  type Judged,
  type SerpWeakness,
} from "./research-engine-policy";

type Operation = "overview" | "difficulty" | "suggestions" | "snapshot";
type Bucket = "seeds" | "wider";
type Phase = "model" | "seeds" | "fallback" | "wider";
export type ResearchPurchase = (
  key: string,
  request: {
    operation: Operation | "domain";
    keywords: string[];
    limit: number;
  },
) => Promise<{ response: KeywordResponse; cached: boolean; settledAt: number }>;
export type ResearchMeasurement = Candidate & {
  seed: string;
  phase: Phase;
  recovered: boolean;
};
type Receipt = Pick<
  KeywordResponse,
  "status" | "id" | "costMicros" | "failure"
> & {
  operation: Operation;
  key: string;
  keywords: string[];
  cached: boolean;
  settledAt: number | null;
};

export function reasonOf(error: unknown) {
  if (error instanceof ResearchPaused) throw error;
  return error instanceof Error ? error.message : String(error);
}

class UnpaidFailure extends Error {}

const spending = () => ({ labsCalls: 0, labsCallsBilled: 0, costMicros: 0 });

export function researchMeasurements(purchase: ResearchPurchase) {
  const spend = { seeds: spending(), wider: spending() };
  const spent = () => spend.seeds.costMicros + spend.wider.costMicros;
  const receipts: Receipt[] = [];
  const counts: Record<Operation, number> = {
    overview: 0,
    difficulty: 0,
    suggestions: 0,
    snapshot: 0,
  };
  const known = new Map<string, number | null>();
  const unresolved = new Set<string>();
  const kdRecovery: {
    asked: number;
    recovered: number;
    barren?: boolean;
    error?: string;
  } = { asked: 0, recovered: 0 };
  const barren = () => kdRecovery.asked >= 20 && kdRecovery.recovered === 0;
  const sources = new Map<string, Candidate[]>();
  const measurements: ResearchMeasurement[] = [];

  async function load(
    bucket: Bucket,
    operation: Operation,
    keywords: string[],
  ) {
    const key = operation + "-" + ++counts[operation];
    const account = spend[bucket];
    const labs = operation === "overview" || operation === "suggestions";
    if (labs) account.labsCalls++;
    const row: Receipt = {
      operation,
      key,
      keywords,
      cached: false,
      settledAt: null,
      id: null,
      status: "uncertain",
      costMicros: 0,
    };
    receipts.push(row);
    const { response, cached, settledAt } = await purchase(key, {
      operation,
      keywords,
      limit: 100,
    });
    const { status, id, failure } = response;
    const costMicros = cached ? 0 : response.costMicros;
    Object.assign(row, { status, id, failure, costMicros, cached, settledAt });
    account.costMicros += costMicros;
    if (labs && !cached && (status === "complete" || costMicros > 0))
      account.labsCallsBilled++;
    if (status !== "complete") {
      const message = [operation, status, failure].filter(Boolean).join(" ");
      if (status === "failed" && !costMicros) throw new UnpaidFailure(message);
      throw new Error(message);
    }
    return { response, costMicros, settledAt };
  }

  function remember(seed: string, rows: Candidate[], phase: Phase) {
    const prior =
      phase === "model" || phase === "fallback" ? sources.get(seed) : undefined;
    sources.set(seed, [...(prior ?? []), ...rows]);
    for (const row of rows)
      measurements.push({ ...row, seed, phase, recovered: false });
  }

  async function overview(proposals: { keyword: string; topic: string }[]) {
    const topics = new Map(
      proposals.map((p) => [normalizeKeyword(p.keyword), p.topic]),
    );
    const { response, costMicros } = await load(
      "seeds",
      "overview",
      proposals.map((p) => p.keyword),
    );
    const rows = candidates(response).map((row) => ({
      ...row,
      proposed: true,
    }));
    for (const row of rows)
      remember(
        topics.get(normalizeKeyword(row.keyword)) ?? "proposed",
        [row],
        "model",
      );
    return { rows, costMicros };
  }

  async function expand(seeds: string[], phase: Exclude<Phase, "model">) {
    const bucket = phase === "wider" ? "wider" : "seeds";
    const results = await Promise.allSettled(
      seeds.map(async (seed) => ({
        seed,
        ...(await load(bucket, "suggestions", [seed])),
      })),
    );
    const errors: string[] = [];
    const rows: Candidate[] = [];
    const completed = [];
    let expanded = 0;
    for (const [i, result] of results.entries()) {
      if (result.status === "rejected") {
        errors.push(seeds[i] + ": " + reasonOf(result.reason));
        continue;
      }
      completed.push(result.value);
    }
    for (const { seed, response } of completed.sort(
      (a, b) => a.settledAt - b.settledAt,
    )) {
      const additions = candidates(response);
      if (additions.length) expanded++;
      remember(seed, additions, phase);
      rows.push(...additions);
    }
    return { rows, errors, expanded };
  }

  const fill = (rows: Candidate[]) => fillDifficulty(rows, known);
  async function recover(
    rows: Candidate[],
    ctx: FilterContext,
    bucket: Bucket,
  ) {
    const keys = kdRecoveryKeys(rows, ctx, 200).filter(
      (key) => !known.has(key) && !unresolved.has(key),
    );
    if (!keys.length) return fill(rows);
    if (barren()) {
      kdRecovery.barren = true;
      for (const key of keys) known.set(key, null);
      return fill(rows);
    }
    try {
      const { response } = await load(bucket, "difficulty", keys);
      const replies = new Map(
        response.metrics?.map((m) => [
          normalizeKeyword(m.keyword),
          m.difficulty,
        ]),
      );
      for (const key of keys) {
        const kd = replies.get(key) ?? null;
        known.set(key, kd);
        kdRecovery.asked++;
        if (kd !== null) kdRecovery.recovered++;
      }
    } catch (error) {
      kdRecovery.error = reasonOf(error);
      if (!(error instanceof UnpaidFailure))
        for (const key of keys) unresolved.add(key);
    }
    return fill(rows);
  }

  async function competition(shortlist: Judged[], now: Date) {
    const scores = new Map<string, SerpWeakness>();
    const before = spent();
    const results = await Promise.allSettled(
      shortlist.map((c) => load("seeds", "snapshot", [c.keyword])),
    );
    const failures: string[] = [];
    for (const [i, result] of results.entries()) {
      const { keyword, intent } = shortlist[i]!;
      if (result.status === "rejected")
        failures.push(keyword + ": " + reasonOf(result.reason));
      else scores.set(keyword, weaknessOf(result.value.response, intent, now));
    }
    return {
      scores,
      serp: { scored: scores.size, costMicros: spent() - before, failures },
    };
  }

  function summarize(ctx: FilterContext) {
    const deadSeeds: { seed: string; rows: number }[] = [];
    const clusters = new Map<string, string>();
    for (const [seed, rows] of sources) {
      for (const row of rows)
        if (!clusters.has(row.keyword)) clusters.set(row.keyword, seed);
      const pool = fill(rows);
      if (
        kdRecoveryKeys(pool, ctx, Number.MAX_SAFE_INTEGER).some(
          (key) => !known.has(key),
        )
      )
        continue;
      if (!filterCandidates(pool, ctx).kept.length)
        deadSeeds.push({ seed, rows: pool.length });
    }
    const measured = measurements.map((row) => {
      const kd = known.get(normalizeKeyword(row.keyword));
      return row.kd === null && typeof kd === "number"
        ? { ...row, kd, recovered: true }
        : row;
    });
    return { measurements: measured, clusters, deadSeeds };
  }

  return {
    overview,
    expand,
    fill,
    recover,
    competition,
    summarize,
    spent,
    spend,
    receipts,
    kdRecovery,
    barren,
  };
}

function candidates(receipt: KeywordResponse): Candidate[] {
  return (receipt.metrics ?? []).map((m) => ({
    keyword: m.keyword,
    volume: m.volume ?? 0,
    kd: m.difficulty,
    detectedLanguage: m.detectedLanguage,
    isAnotherLanguage: m.otherLanguage,
  }));
}
