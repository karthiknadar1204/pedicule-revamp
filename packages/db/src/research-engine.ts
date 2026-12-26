import {
  filterCandidates,
  matchesBlockedTopic,
  normalizeKeyword,
  passesJudge,
  rejectionReason,
  seedKey,
  type Candidate,
  type FilterContext,
  type JudgedCandidate,
} from "./research-choices-math";
import {
  reasonOf,
  researchMeasurements,
  type ResearchPurchase,
} from "./research-engine-measurements";
import {
  batchSize,
  canExpandTopic,
  prioritizedSeeds,
  rankCandidates,
  researchPolicy,
  reservedBatches,
  snapshotShortlist,
  stopMicros,
  widerAllowance,
  widerBatchSize,
  type BackoffState,
  type Judged,
} from "./research-engine-policy";

export {
  nextBackoffState,
  type RankedCandidate,
  type BackoffState,
  type Judged,
} from "./research-engine-policy";
export type {
  ResearchPurchase,
  ResearchMeasurement,
} from "./research-engine-measurements";

export type ResearchEngineInput = {
  seeds: string[];
  skippedDead: number;
  dead: Set<string>;
  needed: number;
  visibleNeeded: number;
  indexedCount: number;
  backoff: BackoffState;
  v2: boolean;
  shadow: boolean;
  now: Date;
  context: FilterContext;
  openPillar: string | null;
};

export type ResearchEngineIO = {
  purchase: ResearchPurchase;
  propose: (limit: number) => Promise<{ keyword: string; topic: string }[]>;
  judge: (
    index: number,
    candidates: Candidate[],
  ) => Promise<(JudgedCandidate | null)[]>;
  widen: (input: {
    seeds: string[];
    failed: Judged[];
    tooHard?: { kdCeiling: number; rejected: number };
  }) => Promise<string[]>;
};

type Rung = 0 | 1 | 2 | 3 | 4;
export type ResearchDecision = {
  keyword: string;
  rung: Rung;
  result: "filtered" | "kept" | "passed" | "rejected" | "unresolved";
  reason: string | null;
  batch: number | null;
};
export type ResearchEngineResult = Awaited<
  ReturnType<typeof runResearchEngine>
>;
export type ResearchMetrics = ResearchEngineResult["metrics"];

function protect(ctx: FilterContext, keywords: string[]): FilterContext {
  return {
    ...ctx,
    takenKeywords: new Set([...ctx.takenKeywords, ...keywords]),
    existingTexts: [...ctx.existingTexts, ...keywords],
  };
}

function researchJudgments(needed: number, judge: ResearchEngineIO["judge"]) {
  const passed: Judged[] = [];
  const failedJudge: Judged[] = [];
  const judgedKeys = new Set<string>();
  const decisions: ResearchDecision[] = [];
  let attempts = 0,
    batches = 0,
    judged = 0;

  function screen(pool: Candidate[], ctx: FilterContext, rung: Rung) {
    const { kept, dropped, reasons } = filterCandidates(pool, ctx);
    for (const { keyword, reason } of reasons)
      decisions.push({
        keyword,
        rung,
        result: "filtered",
        reason,
        batch: null,
      });
    for (const { keyword } of kept)
      decisions.push({
        keyword,
        rung,
        result: "kept",
        reason: null,
        batch: null,
      });
    return { kept, dropped };
  }

  async function qualify(pool: Candidate[], rung: Rung, cap: number) {
    const fresh = pool.filter((row) => !judgedKeys.has(row.keyword));
    for (
      let offset = 0;
      offset < fresh.length && passed.length < needed && batches < cap;
      offset += batchSize
    ) {
      const group = fresh.slice(offset, offset + batchSize);
      const batch = ++attempts;
      for (const { keyword } of group) judgedKeys.add(keyword);
      let verdicts;
      try {
        verdicts = await judge(batch, group);
      } catch (error) {
        const reason = reasonOf(error);
        for (const { keyword } of group)
          decisions.push({
            keyword,
            rung,
            result: "unresolved",
            reason,
            batch,
          });
        throw error;
      }
      batches++;
      judged += group.length;
      for (const [i, candidate] of group.entries()) {
        const verdict = verdicts[i];
        const { keyword } = candidate;
        if (!verdict) {
          decisions.push({
            keyword,
            rung,
            result: "unresolved",
            reason: "Missing judgment",
            batch,
          });
          continue;
        }
        const accepted = passesJudge(verdict);
        const target = accepted ? passed : failedJudge;
        target.push({ ...candidate, ...verdict });
        decisions.push({
          keyword,
          rung,
          result: accepted ? "passed" : "rejected",
          reason: accepted ? null : rejectionReason(verdict),
          batch,
        });
      }
    }
  }

  const withPassed = (ctx: FilterContext) =>
    protect(
      ctx,
      passed.map((c) => normalizeKeyword(c.keyword)),
    );
  return {
    screen,
    qualify,
    passed,
    failedJudge,
    withPassed,
    decisions,
    judgedKeys,
    get batches() {
      return batches;
    },
    get judged() {
      return judged;
    },
  };
}

function createSession(input: ResearchEngineInput, io: ResearchEngineIO) {
  const { needed, visibleNeeded, v2, openPillar } = input;
  const seeds = prioritizedSeeds(input.seeds, openPillar, needed);
  const policy = researchPolicy[v2 ? "v2" : "default"];
  const seedCap = policy.batches - reservedBatches;
  const { pageTypeRoom, kdCeiling } = input.context;
  const strict = {
    ...input.context,
    pageTypeRoom: pageTypeRoom && { ...pageTypeRoom },
  };
  const relaxed = { ...strict, kdCeiling: kdCeiling + 5, minVolume: 10 };
  const data = researchMeasurements(io.purchase);
  const review = researchJudgments(needed, io.judge);

  const filled = () => review.passed.length >= Math.max(visibleNeeded, 1);
  return {
    input,
    io,
    seeds,
    policy,
    seedCap,
    strict,
    relaxed,
    data,
    review,
    filled,
  };
}

type Session = ReturnType<typeof createSession>;

async function measureProposals({ io, policy, data, review, strict }: Session) {
  const { screen, qualify, passed } = review;
  const modelFirst = {
    proposed: 0,
    measured: 0,
    kept: 0,
    passed: 0,
    costMicros: 0,
    error: null as string | null,
  };
  try {
    const proposals = (await io.propose(policy.proposals)).slice(
      0,
      policy.proposals,
    );
    modelFirst.proposed = proposals.length;
    if (proposals.length) {
      const { rows, costMicros } = await data.overview(proposals);
      modelFirst.costMicros = costMicros;
      modelFirst.measured = rows.length;
      const { kept } = screen(
        await data.recover(rows, strict, "seeds"),
        strict,
        0,
      );
      modelFirst.kept = kept.length;
      await qualify(kept, 0, policy.initialBatches);
    }
  } catch (error) {
    modelFirst.error = reasonOf(error);
  }
  modelFirst.passed = passed.length;

  return modelFirst;
}

async function expandSeeds(session: Session, skipExpansion: boolean) {
  const {
    input: { v2 },
    seeds,
    policy,
    data,
    review,
    seedCap,
    strict,
    relaxed,
    filled,
  } = session;
  const { screen, qualify, passed, failedJudge, withPassed } = review;
  let rung: Rung = 1;
  const keptByRung: Partial<Record<Rung, number>> = {};
  let judgeError: string | null = null;
  const initial = skipExpansion ? [] : seeds.slice(0, policy.seedsPerRound);
  const { rows, errors: failures } = await data.expand(initial, "seeds");
  if (failures.length && failures.length === initial.length)
    throw new Error("All initial suggestions failed. " + failures[0]);
  const raw = await data.recover(rows, relaxed, "seeds");
  let candidates = raw.length;
  const first = screen(raw, strict, 1);
  keptByRung[1] = first.kept.length;
  let dropped = first.dropped;
  let widened = false;
  try {
    await qualify(first.kept, 1, seedCap);
    for (const level of [2, 3] as const) {
      if (filled() || !raw.length || review.batches >= seedCap) break;
      rung = level;
      widened = true;
      const screened = screen(
        raw,
        withPassed({ ...relaxed, minVolume: level === 2 ? 20 : 10 }),
        level,
      );
      keptByRung[level] = screened.kept.length;
      dropped = screened.dropped;
      await qualify(screened.kept, level, seedCap);
    }
  } catch (error) {
    if (!passed.length && !failedJudge.length) throw error;
    judgeError = reasonOf(error);
  }

  const fallback = {
    seeds: [] as string[],
    candidates: 0,
    kept: 0,
    passed: 0,
    costMicros: 0,
  };
  for (
    let i = initial.length;
    v2 && !judgeError && !skipExpansion && i < seeds.length;
    i += policy.seedsPerRound
  ) {
    if (filled() || review.batches >= seedCap || data.spent() >= stopMicros)
      break;
    const round = seeds.slice(i, i + policy.seedsPerRound);
    const before = { count: passed.length, spent: data.spent() };
    const backup = await data.expand(round, "fallback");
    failures.push(...backup.errors);
    const ctx = withPassed(relaxed);
    const extra = await data.recover(backup.rows, ctx, "seeds");
    candidates += extra.length;
    const { kept } = screen(extra, ctx, 3);
    if (kept.length) {
      widened = true;
      rung = 3;
    }
    try {
      await qualify(kept, 3, seedCap);
    } catch (error) {
      judgeError = reasonOf(error);
    }
    fallback.seeds.push(...round);
    fallback.candidates += extra.length;
    fallback.kept += kept.length;
    fallback.passed += passed.length - before.count;
    fallback.costMicros += data.spent() - before.spent;
  }

  const thin =
    !skipExpansion && (widened || !candidates) && first.kept.length < 10;
  return {
    rung,
    keptByRung,
    judgeError,
    failures,
    dropped,
    candidates,
    fallback,
    thin,
  };
}

type SeedResult = Awaited<ReturnType<typeof expandSeeds>>;

function nextGroup(
  session: Session,
  remaining: number,
  allowance: number,
  cap: number,
) {
  const { review, data } = session;
  if (review.batches >= cap) return { size: 0, stopped: "Judge call limit" };
  if (data.spent() >= stopMicros)
    return { size: 0, stopped: "Keyword spending threshold" };
  const callsLeft = allowance - data.spend.wider.labsCallsBilled;
  if (callsLeft < 2) return { size: 0, stopped: "Wider request limit" };
  const size = widerBatchSize(
    remaining,
    callsLeft,
    data.spent(),
    data.barren(),
  );
  return {
    size,
    stopped: size > 0 ? null : "Remaining amount below next group estimate",
  };
}

async function exploreWider(session: Session, result: SeedResult) {
  const { io, input, seeds, policy, data, review, strict, relaxed, filled } =
    session;
  const { now } = input;
  const { kdCeiling } = strict;
  const { screen, qualify, failedJudge, withPassed } = review;
  const { judgeError, dropped } = result;
  const allowance = widerAllowance(input.backoff, now);
  let widerSkipped: string | null = null;
  let proposeError: string | null = null;
  const wider = {
    seeds: [] as string[],
    searched: 0,
    candidates: 0,
    kept: 0,
    dropped: {} as Record<string, number>,
    stopped: null as string | null,
    expandedFrom: 0,
    failures: [] as string[],
  };
  const widerRequired =
    !judgeError && !filled() && review.batches < policy.batches;
  if (widerRequired && !allowance)
    widerSkipped =
      "Waiting until " +
      input.backoff.research_backoff_until +
      " after two empty runs";
  if (widerRequired && !widerSkipped && data.spent() >= stopMicros)
    widerSkipped = "Keyword spending reached the wider search threshold";
  if (!widerRequired || widerSkipped) {
    return {
      wider,
      oneHop: false,
      widerSkipped,
      proposeError,
      rung: result.rung,
      keptByRung: result.keptByRung,
    };
  }
  const oneHop = canExpandTopic(
    input.indexedCount,
    dropped.kd,
    result.keptByRung[1]!,
  );
  const tooHard = oneHop ? { kdCeiling, rejected: dropped.kd } : undefined;
  try {
    const proposed = await io.widen({ seeds, failed: failedJudge, tooHard });
    const seen = new Set([...seeds.map(seedKey), ...input.dead]);
    for (const seed of proposed.map(seedKey)) {
      if (
        !seed ||
        seen.has(seed) ||
        matchesBlockedTopic(seed, strict.blockedTopics)
      )
        continue;
      seen.add(seed);
      wider.seeds.push(seed);
      if (wider.seeds.length >= policy.widerSeeds) break;
    }
    const cap = Math.min(policy.batches, review.batches + reservedBatches);
    const pool: Candidate[] = [];
    while (!filled() && wider.searched < wider.seeds.length) {
      const { size, stopped } = nextGroup(
        session,
        wider.seeds.length - wider.searched,
        allowance,
        cap,
      );
      if (stopped) {
        wider.stopped = stopped;
        break;
      }
      const round = wider.seeds.slice(wider.searched, wider.searched + size);
      wider.searched += size;
      const expansion = await data.expand(round, "wider");
      wider.failures.push(...expansion.errors);
      wider.expandedFrom += expansion.expanded;
      pool.push(...expansion.rows);
      wider.candidates = pool.length;
      const ctx = withPassed(relaxed);
      const group = screen(await data.recover(pool, ctx, "wider"), ctx, 4);
      wider.kept = group.kept.length;
      wider.dropped = group.dropped;
      await qualify(
        group.kept.map((row) => ({ ...row, wider: true })),
        4,
        Math.min(cap, review.batches + 1),
      );
    }
    if (!filled() && review.batches < cap && pool.length) {
      const rest = screen(data.fill(pool), withPassed(relaxed), 4);
      await qualify(
        rest.kept.map((row) => ({ ...row, wider: true })),
        4,
        cap,
      );
    }
    if (!pool.length && wider.failures.length)
      proposeError = "No wider suggestions available. " + wider.failures[0];
  } catch (error) {
    proposeError = reasonOf(error);
  }
  return {
    wider,
    oneHop,
    widerSkipped,
    proposeError,
    rung: 4 as const,
    keptByRung: { ...result.keptByRung, 4: wider.kept },
  };
}

export async function runResearchEngine(
  input: ResearchEngineInput,
  io: ResearchEngineIO,
) {
  const session = createSession(input, io);
  const { needed, v2, shadow, now, openPillar } = input;
  const { data, review, seeds, relaxed, filled } = session;
  const { passed, failedJudge, decisions, judgedKeys } = review;
  const modelFirst = await measureProposals(session);
  const skipExpansion = filled();
  const initial = await expandSeeds(session, skipExpansion);
  const exploration = await exploreWider(session, initial);
  const requests = snapshotShortlist(passed, data.spent(), needed, v2);
  const { scores, serp } = await data.competition(requests, now);
  const { measurements, deadSeeds, clusters } = data.summarize(
    protect(relaxed, [...judgedKeys]),
  );
  const ranked = rankCandidates(passed, clusters, scores, openPillar);
  const { spend } = data;

  const metrics = {
    seeds,
    ...initial,
    ...exploration,
    judged: review.judged,
    batches: review.batches,
    kdRecovery: data.kdRecovery,
    deadSeeds: {
      skipped: input.skippedDead,
      marked: deadSeeds.map((d) => d.seed),
    },
    modelFirst,
    skipExpansion,
    serp,
    cluster: openPillar,
    v2,
    shadow,
    labsCalls: spend.seeds.labsCalls + spend.wider.labsCalls,
    labsCallsBilled: spend.seeds.labsCallsBilled + spend.wider.labsCallsBilled,
    spend,
    costMicros: data.spent(),
    receipts: data.receipts,
  };
  return {
    ranked,
    shortlist: requests.map((c) => c.keyword),
    passed,
    failedJudge,
    metrics,
    deadSeeds,
    measurements,
    decisions,
  };
}
