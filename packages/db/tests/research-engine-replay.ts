import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { KeywordResponse } from "@repo/contracts";
import {
  runResearchEngine,
  type ResearchEngineInput,
  type ResearchEngineResult,
  type ResearchPurchase,
  type Judged,
} from "../src/research-engine";
import {
  selectRanked,
  type Candidate,
  type JudgedCandidate,
} from "../src/research-choices-math";

type Archive = {
  input: ResearchEngineInput;
  proposed: { keyword: string; topic: string }[];
  wider: string[];
  judgments: Record<string, JudgedCandidate | null>;
  purchases: Record<string, Awaited<ReturnType<ResearchPurchase>>>;
  engine: ResearchEngineResult;
  admission?: {
    young: boolean;
    open: string[];
    decisions: { keyword: string; status: string }[];
  };
};
type ReferenceResult = {
  order: string[];
  screens: {
    kept: string[];
    filtered: string[];
    dropped: Record<string, number>;
  }[];
  ranked: ResearchEngineResult["ranked"];
  failedJudge: Judged[];
  deadSeeds: ResearchEngineResult["deadSeeds"];
  seeds: string[];
  batches: number;
  judged: number;
  rung: number;
  keptByRung: ResearchEngineResult["metrics"]["keptByRung"];
  dataforseoUsd: number;
  kdRecovery: { asked: number; recovered: number };
};
type Reference = Pick<
  typeof import("../src/research-choices-math"),
  "opportunity" | "pageTypeOf" | "passesJudge" | "kdRecoveryKeys"
> & {
  replay: (
    input: ResearchEngineInput,
    recording: ReturnType<typeof referenceRecording>,
  ) => Promise<ReferenceResult>;
  shortlist: (
    passed: Judged[],
    dataforseoUsd: number,
    needed: number,
    v2: boolean,
  ) => Judged[];
  admit: (
    ranked: ResearchEngineResult["ranked"],
    limits: Parameters<typeof selectRanked>[1],
  ) => { keyword: string; backlog?: boolean }[];
};

const revision = "3926fea583125148786e5f0df4cbe95847fe0dc5";

export async function dispatchReference(checkout: string): Promise<Reference> {
  function section(file: string) {
    const path = revision + ":src/lib/" + file + ".ts";
    const lines = execFileSync(
      "git",
      ["--no-replace-objects", "-C", checkout, "show", path],
      { encoding: "utf8" },
    ).split("\n");
    return (first: number, last: number) =>
      lines.slice(first - 1, last).join("\n");
  }
  const research = section("autopilot/research");
  const math = section("autopilot/math");
  const script = [
    section("article-validate")(142, 174),
    section("writer/evidence")(90, 93),
    section("writer/models")(796, 796),
    section("keyword-research-cache")(272, 274),
    math(9, 9),
    math(392, 721),
    research(93, 216),
    research(258, 266),
    research(1443, 1451),
    "export function shortlist(passed, dataforseoUsd, needed, v2) {",
    research(1001, 1002),
    "return shortlist; } return []; }",
    "export function admit(passed,{needed,visibleNeeded,young:youngSite,open}){",
    "const shadow=true, openTopics=new Set(open), weakness=new Map(), seedOf=keyword=>passed.find(c=>c.keyword===keyword).cluster;",
    research(1025, 1026),
    research(1030, 1048),
    "} return added; }",
    "const screen=filterCandidates;",
    "export async function replay(input, recording) {",
    "const {needed, visibleNeeded, v2, shadow, now, dead, backoff, openPillar, context:filterCtx} = input;",
    "const seedList=input, project=input, profile=recording, creds={billedTo:'own'}, existing={texts:filterCtx.existingTexts};",
    "const {kdCeiling, languageCode:lang}=filterCtx, {cachedKeywordSuggestions,cachedBulkKeywordDifficulty,keywordOverview,judgeCandidates,serpSnapshot,proposeSeeds,proposeKeywords,indexedArticleCount,loc}=recording;",
    "const log=[];",
    "const filterCandidates=(rows,ctx)=>{",
    " const result=screen(rows,ctx), kept=result.kept.map(c=>c.keyword);",
    " const keys=new Set(rows.map(c=>normalizeKeyword(c.keyword)).filter(Boolean));",
    " for (const keyword of kept) keys.delete(keyword);",
    " log.push({kept,filtered:[...keys],dropped:result.dropped});",
    " return result;",
    "};",
    research(527, 536),
    research(600, 643),
    research(676, 777),
    "const openNow = input.openPillar;",
    research(779, 1014),
    "const order = passed.map(c=>c.keyword), screens=log.slice();",
    research(1015, 1023),
    research(1118, 1125),
    "const ranked=passed.map((c,rank)=>({...c,rank,cluster:seedOf(c.keyword),serp:weakness.get(c.keyword)??null,worth:worth(c)}));",
    "return {order, screens, ranked, failedJudge, deadSeeds, seeds, batches, judged, rung, keptByRung,dataforseoUsd,kdRecovery}; }",
  ].join("\n");
  const temp = await mkdtemp(join(tmpdir(), "research-"));
  const modulePath = join(temp, "reference.ts");
  try {
    await writeFile(modulePath, script, { mode: 0o600 });
    return await import(modulePath);
  } finally {
    await rm(temp, { recursive: true });
  }
}

function readArchive(archive: Archive) {
  const { engine, purchases, judgments } = archive;
  const events: { operation: string; keywords: string[] }[] = [];
  const errors: string[] = [];
  let cursor = 0;
  function read(operation: string, keywords: string[]) {
    const expected = engine.metrics.receipts[cursor++];
    events.push({ operation, keywords });
    const receipt = expected && purchases[expected.key];
    if (
      !receipt ||
      operation !== expected.operation ||
      JSON.stringify(keywords) !== JSON.stringify(expected.keywords)
    ) {
      const message = "Receipt mismatch at " + cursor + " (" + operation + ")";
      errors.push(message);
      throw new Error(message);
    }
    return receipt;
  }
  const batches: string[][] = [];
  function judge(batch: Candidate[]) {
    batches.push(batch.map(({ keyword }) => keyword));
    return batch.map(({ keyword }) => {
      const answer = judgments[keyword];
      if (!answer) errors.push("Missing judgment for " + keyword);
      return answer ?? null;
    });
  }
  function check() {
    assert.deepEqual(errors, []);
    assert.equal(
      cursor,
      engine.metrics.receipts.length,
      "Incomplete provider replay",
    );
    return batches;
  }
  return { read, judge, check, events };
}

function referenceRecording(archive: Archive) {
  const saved = readArchive(archive);
  const group: { settledAt: number; deliver: () => void }[] = [];
  const asReference = (response: KeywordResponse, cached: boolean) => {
    if (response.status !== "complete") throw new Error(response.status);
    const cost = cached ? 0 : response.costMicros / 1_000_000;
    const ideas =
      response.metrics?.map((m) => ({
        keyword: m.keyword,
        search_volume: m.volume,
        keyword_difficulty: m.difficulty,
        detected_language: m.detectedLanguage,
        is_another_language: m.otherLanguage,
      })) ?? [];
    const organic =
      response.results?.map((row) => ({
        ...row,
        timestamp: row.publishedAt,
      })) ?? [];
    return {
      cost,
      ideas,
      cached,
      organic,
      forumBlocks: response.forumBlocks ?? 0,
      aiOverview: response.aiOverview ?? false,
    };
  };
  return {
    saved,
    indexedArticleCount: () => archive.input.indexedCount,
    proposeSeeds: () => ({ seeds: archive.wider }),
    proposeKeywords: () => ({ keywords: archive.proposed }),
    judgeCandidates: (
      _project: unknown,
      _profile: unknown,
      batch: Candidate[],
    ) => ({ results: saved.judge(batch) }),
    keywordOverview(keywords: string[]) {
      const { response, cached } = saved.read("overview", keywords);
      return asReference(response, cached);
    },
    cachedKeywordSuggestions(seed: string) {
      const { response, cached, settledAt } = saved.read("suggestions", [seed]);
      return new Promise<ReturnType<typeof asReference>>((resolve, reject) => {
        if (!group.length)
          queueMicrotask(() => {
            for (const item of group
              .splice(0)
              .sort((a, b) => a.settledAt - b.settledAt))
              item.deliver();
          });
        group.push({
          settledAt,
          deliver() {
            if (response.status !== "complete")
              reject(new Error(response.status));
            else resolve(asReference(response, cached));
          },
        });
      });
    },
    cachedBulkKeywordDifficulty(keywords: string[]) {
      const { response, cached } = saved.read("difficulty", keywords);
      const results = asReference(response, cached);
      const received = new Map(
        results.ideas.map((m) => [m.keyword, m.keyword_difficulty]),
      );
      return {
        cost: results.cost,
        kd: new Map(keywords.map((k) => [k, received.get(k) ?? null])),
      };
    },
    async serpSnapshot(keyword: string) {
      const { response, cached } = saved.read("snapshot", [keyword]);
      return asReference(response, cached);
    },
  };
}

export async function compareResearch(checkout: string, archive: Archive) {
  const ref = await dispatchReference(checkout);
  const { input, engine, proposed, wider } = archive;
  input.now = new Date(input.now);
  input.dead = new Set(input.dead);
  input.context.takenKeywords = new Set(input.context.takenKeywords);
  const recording = referenceRecording(archive);
  const expected = await ref.replay(structuredClone(input), recording);
  const observed = readArchive(archive);
  const result = await runResearchEngine(input, {
    purchase: async (_key, request) =>
      observed.read(request.operation, request.keywords),
    propose: async () => proposed,
    widen: async () => wider,
    judge: async (_index, candidates) => observed.judge(candidates),
  });
  assert.deepEqual(
    recording.saved.check(),
    observed.check(),
    "Ordered judgment batches",
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(result)),
    engine,
    "Saved engine vs receipt replay",
  );
  const screens = result.decisions.filter(
    (d) => d.result === "filtered" || d.result === "kept",
  );
  let index = 0;
  for (const { kept, filtered, dropped } of expected.screens) {
    const group = screens.slice(index, index + filtered.length + kept.length);
    const excluded = group.filter((d) => d.result === "filtered");
    assert.deepEqual(
      excluded.map((d) => d.keyword),
      filtered,
      "Filter exclusions at " + index,
    );
    assert.deepEqual(
      group.filter((d) => d.result === "kept").map((d) => d.keyword),
      kept,
      "Filter survivors at " + index,
    );
    for (const [reason, total] of Object.entries(dropped))
      assert.equal(
        excluded.filter((d) => d.reason === reason).length,
        total,
        reason + " at " + index,
      );
    index += group.length;
  }
  assert.equal(index, screens.length, "All screen decisions compared");
  const { metrics, ranked, failedJudge, deadSeeds, shortlist, passed } = result;
  for (const key of [
    "seeds",
    "batches",
    "judged",
    "rung",
    "keptByRung",
  ] as const)
    assert.deepEqual(metrics[key], expected[key], key);
  assert.equal(metrics.kdRecovery.asked, expected.kdRecovery.asked);
  assert.equal(metrics.kdRecovery.recovered, expected.kdRecovery.recovered);
  assert.equal(
    metrics.costMicros,
    Math.round(expected.dataforseoUsd * 1_000_000),
  );
  assert.deepEqual(deadSeeds, expected.deadSeeds, "Dead seeds");
  assert.deepEqual(
    passed.map((c) => c.keyword),
    expected.order,
    "Numerical passes in judge order",
  );
  assert.deepEqual(
    shortlist,
    recording.saved.events
      .filter((e) => e.operation === "snapshot")
      .flatMap((e) => e.keywords),
    "Snapshot order",
  );
  assert.deepEqual(failedJudge, expected.failedJudge, "Refusals");
  assert.deepEqual(ranked, expected.ranked, "Final ranking");
  if (archive.admission) {
    const { young, open, decisions } = archive.admission;
    const limits = {
      young,
      open,
      needed: input.needed,
      visibleNeeded: input.visibleNeeded,
    };
    const admitted = ref.admit(expected.ranked, limits);
    const actual = selectRanked(ranked, limits);
    const byKeyword = new Map(
      decisions.map((row) => [row.keyword, row.status]),
    );
    for (const row of actual) {
      const entry = admitted.find((item) => item.keyword === row.keyword);
      const status = !entry
        ? "deferred"
        : entry.backlog
          ? "pending"
          : "approved";
      assert.equal(row.status, status, "Admission rank " + row.rank);
      assert.equal(
        byKeyword.get(row.keyword),
        status,
        "Saved admission rank " + row.rank,
      );
    }
  }
  return {
    revision,
    requests: metrics.receipts.length,
    measurements: result.measurements.length,
    screened: screens.length,
    judgments: metrics.judged,
    passes: passed.length,
    snapshots: shortlist.length,
    ranked: ranked.length,
  };
}

if (import.meta.main) {
  const [, , checkout, path] = process.argv;
  if (!checkout || !path)
    throw new Error("Expected DispatchSEO checkout and saved research JSON");
  console.log(await compareResearch(checkout, await Bun.file(path).json()));
}
