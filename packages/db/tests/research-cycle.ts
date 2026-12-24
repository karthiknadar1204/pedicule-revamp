import { expect } from "bun:test";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import {
  discoveryEvidence,
  type CurrentUser,
  type ResearchPage,
  type ResearchSheet,
  type TopicDecision,
} from "@repo/contracts";
import {
  analysisService,
  contentQueueService,
  researchRunner,
  dispatchKeywordCycles,
  intelligenceRunner,
  keywordRunner,
  type Database,
} from "../src";
import type { connect } from "../src/connection";
import { refreshDelay } from "../src/research-cycle";
import { required } from "../src/tenant";
import { projectCredential } from "./project-credential";

export async function verifyResearchCycles(
  api: Database,
  worker: Database,
  db: ReturnType<typeof connect>,
  owner: CurrentUser,
  admin: CurrentUser,
  w: string,
  p: string,
  grantId: string,
) {
  const vault = randomBytes(32).toString("base64");
  await projectCredential(api, owner, w, p, "openai", vault);
  const key = await projectCredential(api, owner, w, p, "dataforseo", vault);
  const project = analysisService(api, owner, w, p, true);
  const other = analysisService(api, admin, w, p, true);
  const research = {
    mode: "once",
    connectionId: key.id,
    version: key.version,
  } as const;
  const input = {
    op: "start",
    grantId,
    requestId: randomUUID(),
    research,
  } as const;
  const ai = intelligenceRunner(worker, vault);
  const kw = keywordRunner(worker, vault);
  const today = Date.now();
  const day = 86400000;
  expect(refreshDelay(0, 0, 6)).toBe(28 * day);
  expect(refreshDelay(1, 1, 5)).toBe(6.5 * day);
  expect(refreshDelay(0, null, 1)).toBe(4 * day);
  expect(refreshDelay(2, null, 0)).toBe(6.5 * day);
  expect(refreshDelay(2, 0, 1)).toBe(4 * day);
  expect((await other.get()).keywordConnection).toBeNull();
  await expect(other.update(input)).rejects.toMatchObject({ status: 403 });
  await expect(
    project.update({
      ...input,
      research: { ...research, version: key.version + 1 },
    }),
  ).rejects.toMatchObject({ code: "CONNECTION_UNAVAILABLE" });
  const wake = async () =>
    Promise.all([dispatchKeywordCycles(api), dispatchKeywordCycles(api)]);
  const queue = contentQueueService(api, owner, w, p);
  const item = required((await queue.report()).items[0]);
  const brief = await queue.brief(item.id);
  const requestId = randomUUID();
  await project.update({ ...input, requestId });
  const reader = researchRunner(worker);
  expect(await reader.claim(item.id)).toBeNull();
  const discovery = required(await ai.claim(requestId));
  const candidate = required(
    discovery.context.topics.find((t) => t.id === brief.topic.id),
  );
  const source = required(
    discovery.context.pages.find((page) => page.url === brief.destination),
  );
  const demand = required(candidate.search[0]);
  expect(demand.query).toBe("portfolio builder");
  const choice: TopicDecision = {
    id: candidate.id,
    evidence: createHash("sha256")
      .update(discoveryEvidence(candidate))
      .digest("hex"),
    intent: "informational",
    fit: 0.95,
    pitch: 0.1,
    evergreen: 0.9,
    audience: "Photographers",
    pillar: "Portfolio design",
    competitor: null,
    action: "improve",
    reason: "The page appears outside the top ten.",
    coverageGap: "The landing page omits photo selection and sequencing.",
    nextStep: "Explain how to present a set of images.",
    outline: ["Choose the opening image", "Sequence the photographs"],
    url: source.url,
    quote: source.text,
  };
  expect(
    await ai.profile(discovery, {
      positioning: source.text,
      audiences: [choice.audience],
      products: [demand.query],
      topics: [choice.pillar],
      language: discovery.context.language,
      voice: "Direct",
      facts: [],
    }),
  ).toBe(true);
  expect(
    await ai.finish(
      discovery,
      {
        country: discovery.context.country,
        language: discovery.context.language,
        assessedAt: new Date().toISOString(),
        choices: [choice],
        seeds: [],
      },
      null,
    ),
  ).toBe(true);
  await db`update content_intelligence set research=research||'{"reviewOnly":true}'::jsonb where id=${requestId}`;
  await wake();
  expect((await project.get()).research).toMatchObject({
    phase: "evidence",
    mode: "once",
    planStatus: "researching",
    planTitle: brief.topic.title,
    added: 0,
    reviewedTopics: 1,
  });
  expect(await ai.active(grantId, item.id)).toMatchObject({
    id: requestId,
    ready: true,
  });
  expect(await ai.active(grantId, randomUUID())).toBeUndefined();
  expect(await ai.active(grantId)).toBeUndefined();
  expect(await reader.due()).toContain(item.id);
  const job = required(await reader.claim(item.id));
  expect(await reader.claim(item.id)).toBeNull();
  const evidence = portfolioResearch(source.url, source.text, choice);
  expect(job.context?.keyword).toBe(
    (brief.topic.keywords[0]?.keyword ?? brief.topic.title).toLowerCase(),
  );
  expect(job.context?.cached).toBeNull();
  expect(job.context?.rankings).toBeNull();
  const [stale] =
    await db`select pedicule.research_context(${item.id},${randomUUID()}) as result`;
  expect(stale.result).toBeNull();
  for (const page of evidence.pages)
    expect(await reader.step(job, null, page)).not.toBeNull();
  expect(
    await reader.finish(job, {
      ...evidence.sheet,
      facts: evidence.sheet.facts.slice(0, 10),
    }),
  ).toBe(false);
  expect(await reader.finish(job, evidence.sheet)).toBe(true);
  expect(await reader.finish(job, evidence.sheet)).toBe(false);
  await wake();
  const completed = await project.get();
  expect(completed).toMatchObject({
    active: false,
    status: "ready",
    calls: [],
    research: {
      phase: "complete",
      planStatus: "ready",
      plannedFacts: 11,
      plannedSources: 3,
      attempts: [
        {
          briefId: item.id,
          title: brief.topic.title,
          facts: 11,
          sources: 3,
          pending: false,
          reason: null,
        },
      ],
      nextAt: null,
      spentMicros: 0,
    },
  });
  expect((await queue.brief(item.id)).research?.details?.plan).toEqual(
    evidence.sheet.details?.plan,
  );
  await wake();
  expect(await ai.active(grantId, item.id)).toBeUndefined();
  expect(await ai.claim(requestId)).toBeNull();
  expect(await reader.claim(item.id)).toBeNull();
  await db`update brief_research set due_at=now() where brief_id=${item.id}`;
  const refresh = required(await reader.claim(item.id));
  expect(refresh.previous?.facts).toHaveLength(11);
  expect(
    await reader.finish(refresh, {
      ...evidence.sheet,
      createdAt: new Date().toISOString(),
      status: "insufficient",
      details: undefined,
      sources: evidence.sheet.sources.slice(0, 1),
      facts: evidence.sheet.facts.slice(0, 1),
      reasons: ["Only the project page is available."],
    }),
  ).toBe(true);
  await wake();
  expect((await queue.brief(item.id)).research?.status).toBe("insufficient");
  expect((await project.get()).research).toEqual(completed.research);
  expect(
    await db`select id from keyword_runs where analysis_id=${requestId}`,
  ).toHaveLength(0);
  const first = await project.update(input);
  expect(first.research).toMatchObject({
    phase: "discovery",
    mode: "once",
    round: 0,
  });
  expect((await project.update(input)).id).toBe(first.id);
  const finish = async (id: string, seeds: string[]) => {
    const job = required(await ai.claim(id));
    expect(job.context.cycle).toBeString();
    await expect(
      ai.reserve(id, "topic_evaluation", randomUUID(), 1000, {
        role: "discovery",
        index: 0,
        lease: randomUUID(),
      }),
    ).rejects.toThrow("lease expired");
    expect(
      await ai.finish(
        job,
        {
          seeds,
          choices: [],
          country: job.context.country,
          language: "en",
          assessedAt: new Date().toISOString(),
        },
        null,
      ),
    ).toBe(true);
    return job;
  };
  const proposed = [
    "photography portfolios",
    "photo hosting for studios",
    "watermark artwork",
  ];
  const initial = await finish(input.requestId, proposed);
  await wake();
  const queued =
    await db`select id from keyword_runs where analysis_id=${input.requestId}`;
  expect(queued).toHaveLength(1);
  expect((await project.get()).research).toMatchObject({
    phase: "measuring",
    round: 1,
  });
  const firstJob = required(await kw.claim(queued[0].id));
  expect(firstJob.credential).toBe(key.key);
  expect(
    firstJob.steps.every(
      (s) => s.operation === "overview" || s.operation === "domain",
    ),
  ).toBe(true);
  expect(
    firstJob.steps.find((s) => s.operation === "overview")?.keywords,
  ).toContain(proposed[0]);
  expect(await kw.claim(firstJob.id)).toBeNull();
  for (const step of firstJob.steps) {
    const count = step.operation === "rank" ? step.keywords.length : 1;
    step.receipts = Array.from({ length: count }, () => ({
      id: randomUUID(),
      costMicros: 100,
      code: 20000,
      status: "complete",
      metrics:
        step.operation === "overview"
          ? step.keywords.map((keyword) => ({
              keyword,
              intent: "informational",
              volume: 18,
              difficulty: 5,
            }))
          : [],
      ...(step.operation === "rank" ? { results: [] } : {}),
    }));
  }
  expect(await kw.save(firstJob)).toBe(true);
  await wake();
  expect((await project.get()).research).toMatchObject({
    phase: "evaluating",
    minVolume: 10,
    round: 1,
  });
  const evaluated = await finish(input.requestId, [
    "export artist website images",
    "digital art licensing",
  ]);
  expect(evaluated.context.cycle).not.toEqual(initial.context.cycle);
  expect(evaluated.context.measuredSeeds).toContain(proposed[0]);
  expect(
    evaluated.context.topics.some((t) =>
      t.keywords.some((k) => k.volume === 18),
    ),
  ).toBe(false);
  await wake();
  const second =
    await db`select id from keyword_runs where analysis_id=${input.requestId} and status='queued'`;
  expect(second).toHaveLength(1);
  await project.update({ op: "stop", requestId: input.requestId });
  expect(await kw.claim(second[0].id)).toBeNull();
  const stopped =
    await db`select status,spent_micros from keyword_runs where id=${second[0].id}`;
  expect(stopped[0]).toMatchObject({ status: "partial", spent_micros: 0 });
  for (const problem of ["pending", "price", "failed", "unbilled"]) {
    const requestId = randomUUID();
    await project.update({ ...input, requestId });
    await finish(requestId, [problem + " portfolio templates"]);
    await wake();
    const [queued] =
      await db`select id from keyword_runs where analysis_id=${requestId}`;
    if (problem === "pending") {
      const legacySteps = [
        {
          operation: "rank",
          keywords: ["portfolio templates"],
          language: "en",
          estimate: 6000,
          depth: 100,
          receipts: [],
        },
      ];
      await db`update keyword_runs set steps=${JSON.stringify(legacySteps)}::jsonb where id=${queued.id}`;
    }
    const job = required(await kw.claim(queued.id));
    for (const step of job.steps) {
      const pending = problem === "pending" && step.operation === "rank";
      const failed =
        ["failed", "unbilled"].includes(problem) &&
        step.operation === "overview";
      step.receipts = Array.from(
        { length: step.operation === "rank" ? step.keywords.length : 1 },
        () => ({
          id: randomUUID(),
          costMicros:
            problem === "price"
              ? step.estimate + 1
              : problem === "unbilled"
                ? 0
                : 1,
          code: pending ? 20100 : failed ? 50000 : 20000,
          status: pending ? "pending" : failed ? "failed" : "complete",
          metrics: [],
        }),
      );
    }
    expect(job.steps.some((s) => s.operation === "rank")).toBe(
      problem === "pending",
    );
    if (problem === "pending") {
      expect(await kw.save(job)).toBe(true);
      expect((await project.get()).research?.pendingRankings).toBe(
        job.steps
          .filter((s) => s.operation === "rank")
          .flatMap((s) => s.receipts).length,
      );
      await db`update keyword_runs set next_at=now() where id=${job.id}`;
      const resumed = required(await kw.claim(job.id));
      expect(await kw.save(resumed, "partial")).toBe(true);
    } else expect(await kw.save(job, "partial")).toBe(true);
    await wake();
    expect((await project.get()).research?.phase).toBe(
      problem === "unbilled" ? "evaluating" : "blocked",
    );
    expect(
      await db`select id from keyword_runs where analysis_id=${requestId}`,
    ).toHaveLength(1);
    await project.update({ op: "stop", requestId });
  }
  const repeat = {
    ...input,
    requestId: randomUUID(),
    research: { ...research, mode: "continuous" as const },
  };
  await project.update(repeat);
  await finish(repeat.requestId, ["new layout suggestions"]);
  await wake();
  const fresh =
    await db`select id from keyword_runs where analysis_id=${repeat.requestId} and status='queued'`;
  expect(fresh).toHaveLength(1);
  const unsettled = required(await kw.claim(fresh[0].id));
  expect(await kw.save(unsettled, "uncertain")).toBe(true);
  await wake();
  await wake();
  expect((await project.get()).research?.phase).toBe("blocked");
  expect(
    await db`select id from keyword_runs where analysis_id=${repeat.requestId}`,
  ).toHaveLength(1);
  await project.update({ op: "stop", requestId: repeat.requestId });
  await expect(
    project.update({ ...input, requestId: randomUUID() }),
  ).rejects.toMatchObject({ code: "RESEARCH_UNCERTAIN" });
  await db`update keyword_runs set status='partial' where id=${unsettled.id}`;
  const saved = randomUUID();
  await expect(
    project.update({
      ...repeat,
      requestId: randomUUID(),
      research: { ...repeat.research, savedOnly: true },
    }),
  ).rejects.toMatchObject({ code: "SETUP_INCOMPLETE" });
  await project.update({
    ...input,
    requestId: saved,
    research: { ...research, savedOnly: true },
  });
  const review = await finish(saved, ["unmeasured new buyer need"]);
  expect(review.context.savedOnly).toBe(true);
  await wake();
  expect((await project.get()).research).toMatchObject({
    phase: "complete",
    mode: "once",
    savedOnly: true,
    round: 0,
    spentMicros: 0,
  });
  expect(
    await db`select id from keyword_runs where analysis_id=${saved}`,
  ).toHaveLength(0);
  const schedule = randomUUID();
  await project.update({ ...repeat, requestId: schedule });
  const active = await finish(schedule, []);
  await db`update content_intelligence set research=research||'{"reviewOnly":true}'::jsonb where id=${schedule}`;
  await wake();
  const waiting = required((await project.get()).research);
  expect(waiting.phase).toBe("waiting");
  expect(Date.parse(required(waiting.nextAt))).toBeGreaterThan(today + 3 * day);
  expect(await ai.claim(schedule)).toBeNull();
  await db`update content_intelligence set research_due_at=now(),discovery=jsonb_set(discovery,'{assessedAt}',to_jsonb((now()-interval '8 days')::timestamptz)) where id=${schedule}`;
  expect((await project.get()).status).toBe("stale");
  await wake();
  const next = await finish(schedule, []);
  expect(next.context.cycle).not.toEqual(active.context.cycle);
  await project.update({ op: "stop", requestId: schedule });
  const single = randomUUID();
  await project.update({ ...input, requestId: single });
  await finish(single, proposed);
  await db`update content_intelligence set research=research||'{"reviewOnly":true}'::jsonb where id=${single}`;
  await wake();
  expect(await project.get()).toMatchObject({
    active: false,
    status: "ready",
    research: { phase: "complete", mode: "once", nextAt: null },
  });
  expect(await ai.active(grantId)).toBeUndefined();
  await wake();
  expect(await ai.claim(single)).toBeNull();
  const full = randomUUID();
  const backlog = [
    "framing",
    "composition",
    "lighting",
    "aperture",
    "lenses",
    "portraits",
    "contrast",
    "color",
  ].map((title) => ({
    grantId,
    country: brief.country,
    addedAt: new Date().toISOString(),
    topic: {
      ...brief.topic,
      id: randomUUID(),
      title,
      action: "create",
      keywords: [],
      search: [],
      questions: [],
    },
  }));
  await db`update content_connections set idea_backlog=${JSON.stringify(backlog)}::jsonb where launch_id=${grantId}`;
  await project.update({
    ...repeat,
    requestId: full,
    research: { ...repeat.research, articlesPerWeek: 1 },
  });
  const initialFull = await finish(full, []);
  expect(initialFull.context.screen?.needed).toBe(0);
  await wake();
  expect((await project.get()).research).toMatchObject({
    phase: "waiting",
    backlogCount: 2,
    added: 6,
  });
  await db`update content_intelligence set research_due_at=now(),
    research=jsonb_set(research,'{lastCycleAt}',to_jsonb(now()-interval '8 days'))
    where id=${full}`;
  await wake();
  expect(await ai.claim(full)).toBeNull();
  const scheduled = async () => {
    const state = required((await project.get()).research);
    expect(state.phase).toBe("waiting");
    expect(Date.parse(required(state.nextAt))).toBeGreaterThan(
      Date.now() + 6 * day,
    );
  };
  await scheduled();
  await db`update content_intelligence set research_due_at=now(),
    discovery=jsonb_set(discovery,'{assessedAt}',to_jsonb(now()-interval '157 hours'))
    where id=${full}`;
  await wake();
  const refreshed = await finish(full, proposed);
  expect(refreshed.context.proposeSeeds).toBe(false);
  expect(refreshed.context.screen?.needed).toBe(0);
  expect(refreshed.context.topics.map((topic) => topic.id)).toContain(
    brief.topic.id,
  );
  await wake();
  await scheduled();
  await wake();
  expect(await ai.claim(full)).toBeNull();
  expect(
    await db`select id from keyword_runs where analysis_id=${full}`,
  ).toHaveLength(0);
  await project.update({ op: "stop", requestId: full });
}

function portfolioResearch(url: string, text: string, choice: TopicDecision) {
  const createdAt = new Date().toISOString();
  const guide = "https://guide.example.org/portfolio";
  const manual = "https://photo.example.org/composition";
  const example =
    "Check the tonal contrast in adjacent black and white photographs.";
  const guidance = [
    "Choose a consistent theme before selecting images.",
    "Pick an opening image that establishes the subject.",
    "Compare near duplicates and keep the strongest version.",
    "Limit the selection to photographs that fit the theme.",
    "Vary the distance between the camera and its subject.",
    "Check how adjacent photographs balance each other.",
    "Use captions when a photograph needs additional context.",
    "Preview the complete sequence on a phone.",
    "Close with an image that recalls the opening theme.",
  ];
  const pages: ResearchPage[] = [
    {
      url,
      finalUrl: url,
      title: "Studio",
      text,
      kind: "owned",
      position: null,
      retrievedAt: createdAt,
      error: null,
    },
    {
      url: guide,
      finalUrl: guide,
      title: "Photographic sequencing",
      text: guidance.join("\n"),
      kind: "search",
      position: 2,
      retrievedAt: createdAt,
      error: null,
    },
    {
      url: manual,
      finalUrl: manual,
      title: "Using contrast",
      text: example,
      kind: "search",
      position: 3,
      retrievedAt: createdAt,
      error: null,
    },
  ];
  const sheet: ResearchSheet = {
    status: "ready",
    createdAt,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    sources: pages,
    reasons: [],
    issues: [],
    contribution: choice.nextStep,
    facts: [
      { url, kind: "capability", quote: text },
      ...guidance.map((quote) => ({
        url: guide,
        kind: "guidance" as const,
        quote,
      })),
      { url: manual, kind: "guidance", quote: example },
    ],
    details: {
      search: "rankings",
      peopleAlsoAsk: [],
      relatedSearches: [],
      coverage: [],
      medianWords: null,
      gaps: [choice.coverageGap],
      pageText: text,
      reviews: [
        {
          problems: [],
          reason: "Both sections address the missing instructions.",
        },
      ],
      plan: {
        title: "Present a photography portfolio",
        description: choice.nextStep,
        slug: "portfolio-sequence",
        format: "Page improvement",
        intent: choice.intent,
        reader: choice.audience,
        voice: "Direct",
        contribution: choice.nextStep,
        evidence: [1, 2, 6],
        targetWords: 180,
        passage: text,
        faq: [],
        sections: choice.outline.map((heading, i) => ({
          heading,
          purpose: choice.nextStep,
          factIds: i ? [6, 7, 8, 9, 10, 11] : [1, 2, 3, 4, 5],
        })),
      },
    },
  };
  return { pages, sheet };
}
