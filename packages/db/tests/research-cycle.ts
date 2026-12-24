import { expect } from "bun:test";
import { randomUUID, randomBytes } from "node:crypto";
import type { CurrentUser } from "@repo/contracts";
import {
  analysisService,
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
  ).toBe(true);
  await wake();
  const second =
    await db`select id from keyword_runs where analysis_id=${input.requestId} and status='queued'`;
  expect(second).toHaveLength(1);
  await project.update({ op: "stop", requestId: input.requestId });
  expect(await kw.claim(second[0].id)).toBeNull();
  const stopped =
    await db`select status,spent_micros from keyword_runs where id=${second[0].id}`;
  expect(stopped[0]).toMatchObject({ status: "partial", spent_micros: 0 });
  for (const problem of ["pending", "price", "failed"]) {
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
      const failed = problem === "failed" && step.operation === "overview";
      step.receipts = Array.from(
        { length: step.operation === "rank" ? step.keywords.length : 1 },
        () => ({
          id: randomUUID(),
          costMicros: problem === "price" ? step.estimate + 1 : 1,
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
    expect((await project.get()).research?.phase).toBe("blocked");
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
}
