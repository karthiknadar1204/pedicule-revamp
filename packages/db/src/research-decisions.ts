import {
  domainDifficulty,
  type KeywordResponse,
  type ResearchCandidate,
} from "@repo/contracts";
import { day } from "./keyword-rules";
import {
  backlogNeeded,
  backlogTarget,
  existingTopics,
  ideasNeeded,
  isYoungSite,
  pageTypeRoom,
  rejectionReason,
  researchModels,
  searchDemand,
  seedsFor,
  selectRanked,
  type JudgedCandidate,
  type SearchDecision,
} from "./research-choices";
import {
  runResearchEngine,
  type ResearchEngineResult,
} from "./research-engine";
import { ResearchPaused } from "./research-pause";
import type { researchProvider } from "./research-provider";
import type { ResearchRun, ResearchResult } from "./research-schema";

type IO = ReturnType<typeof researchProvider>;
function scores(v: JudgedCandidate | null) {
  return {
    fit: v?.fit ?? null,
    evergreen: v?.evergreen ?? null,
    intent: v?.intent ?? null,
    competitor: v?.pitch ?? null,
  };
}
function searchCandidate(row: SearchDecision): ResearchCandidate {
  return {
    keyword: row.keyword,
    status: row.status,
    source: "search",
    reason: row.reason,
    days: row.days,
    impressions: row.impressions,
    position: row.position,
    volume: null,
    difficulty: null,
    cluster: null,
    shortlist: null,
    rank: null,
    worth: null,
    priority: null,
    signals: [],
    competition: null,
    ...scores(row.verdict),
  };
}
function discovery(keyword: string): ResearchCandidate {
  return {
    keyword,
    source: "discovery",
    status: "unresolved",
    reason: "No qualification returned",
    days: null,
    impressions: null,
    position: null,
    volume: null,
    difficulty: null,
    cluster: null,
    shortlist: null,
    rank: null,
    worth: null,
    priority: null,
    signals: [],
    competition: null,
    ...scores(null),
  };
}
function summarize(
  engine: ResearchEngineResult,
  limits: Parameters<typeof selectRanked>[1],
  results: Map<string, KeywordResponse>,
) {
  const candidates = new Map<string, ResearchCandidate>();
  for (const row of selectRanked(engine.ranked, limits)) {
    const index = engine.shortlist.indexOf(row.keyword);
    const snapshot = results.get("snapshot-" + (index + 1));
    const competition = row.serp
      ? {
          aiOverview: row.serp.aiOverview,
          forums: row.serp.forums,
          outdated: row.serp.old,
          results: (snapshot?.results ?? []).map(({ url, title }) => ({
            url,
            title,
          })),
        }
      : null;
    candidates.set(row.keyword, {
      ...discovery(row.keyword),
      ...scores(row),
      rank: row.rank + 1,
      shortlist: index < 0 ? null : index + 1,
      worth: row.worth,
      cluster: row.cluster,
      volume: row.volume,
      difficulty: row.kd,
      status: row.status,
      reason: row.reason,
      competition,
    });
  }
  for (const row of engine.failedJudge)
    candidates.set(row.keyword, {
      ...discovery(row.keyword),
      ...scores(row),
      status: "rejected",
      reason: rejectionReason(row) ?? "Did not qualify",
      volume: row.volume,
      difficulty: row.kd,
    });
  const measured = new Map(engine.measurements.map((m) => [m.keyword, m]));
  for (const row of [...engine.decisions].reverse()) {
    const previous = candidates.get(row.keyword);
    if (
      previous &&
      (previous.status !== "skipped" || row.result !== "unresolved")
    )
      continue;
    const raw = measured.get(row.keyword);
    const skipped = row.result === "filtered" || row.result === "kept";
    candidates.set(row.keyword, {
      ...discovery(row.keyword),
      status: skipped ? "skipped" : "unresolved",
      reason: skipped
        ? (row.reason ?? "Outside the qualification batch")
        : row.reason === "Missing judgment"
          ? "Missing qualification result"
          : "Qualification unavailable",
      volume: raw?.volume ?? null,
      difficulty: raw?.kd ?? null,
    });
  }
  return [...candidates.values()];
}
type Outcome = {
  status: "skipped" | "completed";
  reason: string | null;
  result: ResearchResult | null;
};

export async function decideResearch(
  run: ResearchRun,
  io: IO,
): Promise<Outcome> {
  const { input, request, createdAt: now } = run;
  const { profile, history, stats, articlesPerWeek } = input;
  const search = request.shadow
    ? { decisions: [], days: 0, room: 0 }
    : await searchDemand(profile, history, now, stats, io.model);
  const added = search.decisions.filter(
    (c) => c.status === "approved" || c.status === "pending",
  );
  const approved = added.filter((c) => c.status === "approved");
  const result: ResearchResult = {
    candidates: search.decisions.map(searchCandidate),
    searchDays: search.days,
    searchRoom: search.room,
    engine: null,
    measured: 0,
    passed: 0,
    shortlist: [],
    deadSeeds: [],
  };
  if (added.length) await io.saveDemand(result);
  const needed = backlogNeeded(
    stats.total + added.length,
    backlogTarget(articlesPerWeek),
  );
  const visibleNeeded = ideasNeeded(
    stats.approved + approved.length,
    articlesPerWeek,
  );
  if (!needed)
    return {
      status: added.length ? "completed" : "skipped",
      reason: "The idea backlog is full.",
      result,
    };
  const effective = {
    ...history,
    approved: [...history.approved, ...approved.map((c) => c.keyword)],
    topics: [
      ...history.topics,
      ...added.map((c) => ({ keyword: c.keyword, title: null })),
    ],
  };
  const dead = new Set(request.shadow && request.ignoreDead ? [] : input.dead);
  const young = isYoungSite(input.projectCreated, +now);
  const seeds = seedsFor(profile, effective, dead, young);
  if (!seeds.seeds.length && !seeds.skippedDead)
    return {
      status: added.length ? "completed" : "skipped",
      reason: "The profile supplied no usable research topics.",
      result: added.length ? result : null,
    };
  const domain = await io
    .purchase("domain", { operation: "domain", keywords: [], limit: 100 })
    .catch((error) => {
      if (error instanceof ResearchPaused) throw error;
      return null;
    });
  const { keywords, texts } = existingTopics(effective);
  const recent = [
    ...added.map((c) => ({ keyword: c.keyword, createdAt: now.toISOString() })),
    ...input.recent,
  ].slice(0, 10);
  const rating = domain?.response.strength?.rating;
  const context = {
    kdCeiling: domainDifficulty(rating ?? input.lastRating ?? null),
    languageCode: profile.language,
    blockedTopics: profile.blockedTopics,
    takenKeywords: keywords,
    existingTexts: texts,
    pageTypeRoom: pageTypeRoom(
      (+now - Date.parse(input.projectCreated)) / day,
      recent,
      now,
    ),
  };
  const open = young ? input.open : [];
  const engine = await runResearchEngine(
    {
      ...seeds,
      dead,
      needed,
      visibleNeeded,
      indexedCount: input.indexedCount,
      backoff: input.backoff,
      v2: request.policy === "v2",
      shadow: request.shadow,
      now,
      context,
      openPillar: input.pillar,
    },
    {
      ...researchModels(profile, effective, dead, open, io.model),
      purchase: io.purchase,
    },
  );
  const candidates = summarize(
    engine,
    { needed, visibleNeeded, young, open },
    io.results,
  );
  const { metrics } = engine;
  const notices = [
    rating == null &&
      (input.lastRating != null
        ? "The domain refresh failed. The last known rating was used."
        : "Domain strength was unavailable. The most conservative difficulty limit was used."),
    metrics.modelFirst.error &&
      "The initial model suggestions could not be evaluated in full.",
    (metrics.failures.length > 0 || metrics.wider.failures.length > 0) &&
      "Some keyword searches were unavailable.",
    metrics.proposeError && "Wider research could not finish.",
    metrics.judgeError && "Some qualification results were unavailable.",
    metrics.kdRecovery.error && "Some difficulty scores remain unknown.",
    metrics.serp.failures.length > 0 &&
      "Some ranking snapshots were unavailable.",
    metrics.widerSkipped,
  ].filter(Boolean);
  return {
    status: "completed",
    reason: notices.join(" ") || null,
    result: {
      ...result,
      engine,
      measured: engine.measurements.length,
      passed: engine.passed.length,
      shortlist: engine.shortlist,
      deadSeeds: engine.deadSeeds.map((d) => d.seed),
      candidates: [...result.candidates, ...candidates],
    },
  };
}
