import { holdWriter } from "./writing-cadence";
import { expect } from "bun:test";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  prepareRevision,
  editorialStatements,
  verifyArticle,
  type ArticleBody,
  type CurrentUser,
} from "@repo/contracts";
import {
  contentQueueService,
  editorialRunner,
  publicationStore,
  nextPageBuild,
  spendingService,
  writingRunner,
  writingService,
  type Database,
} from "../src";
import type { connect } from "../src/connection";
import { required, setScope } from "../src/tenant";

const article: ArticleBody = {
  title: "Use a portfolio builder to arrange a photo series",
  description:
    "Choose an opening image, arrange a short photo series and use a phone to check that the portfolio tells a clear story from start to finish.",
  slug: "portfolio-builder-photo-series",
  introduction:
    "Use the portfolio builder to show how a place changes over a day. Choose a consistent theme before uploading your photographs. For example, a street market portfolio could begin with a quiet entrance, show traders setting up their stalls and close with an empty square.",
  sections: [
    {
      heading: "Choose the opening photograph",
      paragraphs: [
        "Open the portfolio builder in the project menu and upload the photographs. Pick a first image that establishes the location. If your first photograph only shows a hand exchanging coins, a visitor may miss the market setting. Try a wider frame that shows the entrance and nearby stalls together.",
      ],
      factIds: [1, 2, 3, 6, 7],
      linkIds: [],
    },
    {
      heading: "Check the sequence on a phone",
      paragraphs: [
        "Preview the portfolio on a phone and compare neighboring photographs. Check whether each scene adds a new detail. If two pictures show the same customer at the same stall, keep the clearer one. Add a caption to each photograph and finish with an image that returns to your opening theme.",
      ],
      factIds: [4, 5, 8, 9, 10],
      linkIds: [],
    },
  ],
};

type Scenario = {
  db: ReturnType<typeof connect>;
  api: Database;
  worker: Database;
  owner: CurrentUser;
  admin: CurrentUser;
  runId: string;
  vault: string;
};

export async function verifyEditorial({
  db,
  api,
  worker,
  owner,
  admin,
  runId,
  vault,
}: Scenario) {
  const writer = writingRunner(worker, vault);
  const task = required((await writer.claim(runId))?.task);
  const { workspaceId: w, projectId: p, destination } = task.brief;
  const canonical = required(destination);
  const writing = writingService(api, owner, w, p, false);
  const restricted = writingService(api, admin, w, p, false);
  const reviews = editorialRunner(worker);
  const receipt = {
    model: "fixture",
    responseId: runId,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    costMicros: 1000,
  };
  const draft = required(prepareRevision(task, article, "managed", receipt));
  const resume = await holdWriter(api, owner, w, p);
  expect(await writer.finish(runId, receipt, draft, null, false)).toBe(true);
  expect(await writer.finish(runId, receipt, draft, null, false)).toBe(false);
  expect(await reviews.due()).not.toContain(draft.id);
  expect((await writing.report()).revisions.map((r) => r.id)).toEqual([
    draft.id,
  ]);
  await resume();
  expect((await writing.report()).pace).toMatchObject({
    count: 1,
    quota: 1,
    available: false,
  });
  await expect(
    api.db.$client.query("select pedicule.claim_editorial($1)", [draft.id]),
  ).rejects.toMatchObject({ code: "42501" });
  expect(await reviews.due()).toContain(draft.id);
  const claims = await Promise.all([
    reviews.claim(draft.id),
    reviews.claim(draft.id),
  ]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  const first = required(claims.find(Boolean));
  const check = (job: typeof first) =>
    verifyArticle({
      task: job.task,
      article: job.draft.article,
      canonical,
      others: job.others,
      pages: job.pages,
      invalidUrls: [],
    });
  const evidence = {
    model: "editorial-test",
    summary: "A sequence for portfolio photographs.",
    claims: editorialStatements(article, task.language).map(
      ({ location, statement }) => {
        const citation = statement.startsWith("Open the portfolio builder")
          ? [1, 2]
          : statement.startsWith("Preview the portfolio")
            ? [5]
            : statement.startsWith("Add a caption")
              ? [4, 10]
              : [];
        return {
          location,
          statement,
          verdict: citation.length
            ? ("supported" as const)
            : ("advice" as const),
          confidence: 1,
          reason: citation.length
            ? "Portfolio builder instructions."
            : "An editorial suggestion for selecting photographs.",
          sources: citation.map((id) => {
            const source = draft.sources[id - 1]!;
            return { url: source.url, quote: source.quote! };
          }),
        };
      },
    ),
    findings: [],
  };
  const passed = check(first);
  expect(passed.passes).toEqual([[]]);
  const expireLease = (id: string) =>
    db`update article_revisions set due_at=now()-interval '1 second' where id=${id}`;
  await expireLease(draft.id);
  const retry = required(await editorialRunner(worker).claim(draft.id));
  expect(retry.lease).not.toBe(first.lease);
  expect(await reviews.finish(first, canonical, passed)).toBe(false);
  expect(await reviews.finish(retry, canonical, check(retry))).toBe(false);
  for (const claims of [
    evidence.claims.slice(1),
    [...evidence.claims].reverse(),
    evidence.claims.map((c) => ({
      ...c,
      sources: c.sources.map((s) => ({
        ...s,
        quote: "Unrelated source material.",
      })),
    })),
  ]) {
    expect(
      await reviews.finish(retry, canonical, {
        ...check(retry),
        evidence: { ...evidence, claims },
      }),
    ).toBe(false);
  }
  expect(
    await reviews.finish(retry, canonical, {
      ...check(retry),
      evidence: { ...evidence, findings: ["Unsubstantiated claim."] },
    }),
  ).toBe(false);
  expect(
    await reviews.finish(retry, canonical, { ...check(retry), evidence }),
  ).toBe(true);
  expect(await reviews.finish(retry, canonical, passed)).toBe(false);
  expect(await reviews.due()).not.toContain(draft.id);
  expect((await writing.report()).revisions[0]?.review).toMatchObject({
    status: "ready",
    canonical,
    passes: [[]],
  });

  const pages = publicationStore(api, owner, w, p, draft.id, vault);
  const { sha } = await pages.get();
  const usage = async () =>
    (await spendingService(api, owner, w, p, vault).get()).usage;
  const before = await usage();
  await expect(
    publicationStore(api, admin, w, p, draft.id, vault).enqueue(
      "preview",
      false,
      sha,
    ),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    pages.enqueue("preview", false, "invalid"),
  ).rejects.toMatchObject({ code: "QUEUE_CHANGED" });
  await pages.enqueue("preview", true, sha);
  expect(await nextPageBuild(api)).toMatchObject({
    w,
    p,
    revision: draft.id,
    actor: owner.id,
  });
  await api.db.transaction(async (tx) => {
    const workspace = crypto.randomUUID();
    const project = crypto.randomUUID();
    await setScope(tx, admin.id, workspace, project, "");
    const due = await tx.execute(sql`select * from pedicule.next_page_build()`);
    expect(due.rows[0]).toMatchObject({ w, p, actor: owner.id });
    const { rows } = await tx.execute(sql`select pedicule.actor() as actor,
      current_setting('pedicule.workspace') as workspace,
      current_setting('pedicule.project') as project`);
    expect(rows[0]).toEqual({ actor: admin.id, workspace, project });
  });
  const pageClaims = await Promise.all([pages.claim(), pages.claim()]);
  expect(pageClaims.filter(Boolean)).toHaveLength(1);
  const original = required(pageClaims.find(Boolean));
  const pin = required(original.modelRoutes?.design?.[0]);
  expect(original.modelRoutes?.visual?.[0]).toMatchObject(pin);
  expect((await pages.key(original, pin)).length).toBeGreaterThan(0);
  await expect(
    pages.key(original, { ...pin, version: pin.version + 1 }),
  ).rejects.toMatchObject({ status: 409 });
  const report = {
    spentMicros: 2250,
    spentUnits: 2,
    generatedAt: new Date().toISOString(),
  };
  const progress = JSON.stringify({
    design: crypto.randomUUID(),
    call: crypto.randomUUID(),
  });
  const restart = publicationStore(api, owner, w, p, draft.id, vault);
  const duplicate = required(await restart.resume(original));
  expect(
    await restart.resume({ id: original.id, lease: crypto.randomUUID() }),
  ).toBeNull();
  await expect(
    publicationStore(api, admin, w, p, draft.id, vault).resume(original),
  ).rejects.toMatchObject({ status: 403 });
  await pages.saveProgress(original, progress);
  await expect(restart.saveProgress(duplicate, "late")).rejects.toMatchObject({
    code: "STALE_DRAFT",
  });
  await expect(
    restart.checkpoint(duplicate, { status: "failed", report: {} }),
  ).rejects.toMatchObject({ code: "STALE_DRAFT" });
  const resumed = required(await restart.resume(original));
  expect(resumed).toMatchObject({ progress, attempts: 1, artifact: null });
  await db`update page_builds set due=now()+interval '15 seconds' where id=${original.id}`;
  await restart.checkpoint(resumed, { status: "building", progress, report });
  const [row] =
    await db`select progress, due>now()+interval '1 minute' as renewed from page_builds where id=${original.id}`;
  expect(row.renewed).toBe(true);
  expect(row.progress).not.toContain(progress);
  expect(JSON.stringify(await pages.get())).not.toContain(progress);
  await db`update page_builds set due=now()-interval '1 second' where id=${original.id}`;
  expect(await pages.resume(resumed)).toBeNull();
  const page = required(await restart.claim());
  expect(page).toMatchObject({ progress, attempts: 2, report });
  expect(page.lease).not.toBe(original.lease);
  expect(await pages.resume(resumed)).toBeNull();
  await expect(pages.saveProgress(resumed, "late")).rejects.toMatchObject({
    code: "STALE_DRAFT",
  });
  const artifact = crypto.randomUUID();
  const desktop = Buffer.from("desktop").toString("base64");
  const mobile = Buffer.from("mobile").toString("base64");
  await pages.checkpoint(page, {
    status: "preview",
    report,
    artifact,
    desktop,
    mobile,
  });
  expect(await nextPageBuild(api)).toBeUndefined();
  expect(await usage()).toMatchObject({
    spentMicros: before.spentMicros + 2250,
    spentUnits: before.spentUnits + 2,
  });
  expect((await pages.image("desktop")).toString()).toBe("desktop");
  expect((await pages.image("mobile")).toString()).toBe("mobile");
  expect(await pages.resume(page)).toBeNull();
  const [savedPage] =
    await db`select artifact,progress from page_builds where id=${page.id}`;
  expect(savedPage.artifact).not.toContain(artifact);
  expect(savedPage.progress).toBeNull();
  await expect(
    pages.checkpoint(page, { status: "preview", report }),
  ).rejects.toMatchObject({ code: "STALE_DRAFT" });
  const policy = { op: "policy", requireApproval: true } as const;
  const approval = { op: "approve", revisionId: draft.id } as const;
  const edited = structuredClone(article);
  const start = required(edited.sections[0]);
  start.paragraphs[0] += " Studio costs $999 a month.";
  const edit = {
    op: "edit",
    revisionId: draft.id,
    researchAt: draft.researchAt,
    article: edited,
  } as const;
  for (const change of [
    policy,
    approval,
    edit,
    { op: "recheck", revisionId: draft.id },
  ] as const) {
    await expect(restricted.update(change)).rejects.toMatchObject({
      status: 403,
    });
  }
  const awaiting = await writing.update(policy);
  expect(awaiting.revisions[0]?.review?.status).toBe("approval");
  expect(awaiting.pace?.reviews).toBe(1);
  await expect(pages.enqueue("pull_request", false, sha)).rejects.toMatchObject(
    { code: "REVIEW_REQUIRED" },
  );
  const approved = await writing.update(approval);
  expect(approved.revisions[0]?.review?.status).toBe("approved");
  expect(approved.pace?.reviews).toBe(0);
  await pages.enqueue("pull_request", false, sha);
  await writing.update({ op: "recheck", revisionId: draft.id });
  expect(await nextPageBuild(api)).toBeUndefined();
  expect(await pages.claim()).toBeNull();
  const refreshed = required(await reviews.claim(draft.id));
  expect(
    await reviews.finish(refreshed, canonical, {
      ...check(refreshed),
      evidence,
    }),
  ).toBe(true);
  expect(await nextPageBuild(api)).toBeUndefined();
  await writing.update(approval);
  expect(await nextPageBuild(api)).toMatchObject({ revision: draft.id });
  const rebuilt = required(await pages.claim());
  expect(rebuilt).toMatchObject({ kind: "preview", artifact: null, report });
  expect(await pages.get()).toMatchObject({ images: false });
  await pages.saveProgress(rebuilt, progress);
  await pages.enqueue("off", true, sha);
  expect(await pages.resume(rebuilt)).toBeNull();
  await pages.enqueue("preview", false, sha);
  const restarted = required(await pages.claim());
  expect(restarted).toMatchObject({ progress: null, report });
  const refreshedArtifact = crypto.randomUUID();
  await pages.checkpoint(restarted, {
    status: "preview",
    artifact: refreshedArtifact,
    desktop,
    mobile,
    report,
  });
  await pages.enqueue("pull_request", false, sha);
  const wrongVault = randomBytes(32).toString("base64");
  expect(
    await publicationStore(api, owner, w, p, draft.id, wrongVault).claim(),
  ).toBeNull();
  expect(await nextPageBuild(api)).toBeUndefined();
  expect(await pages.get()).toMatchObject({
    status: "failed",
    images: true,
    report: { ...report, error: "VAULT_UNAVAILABLE" },
  });
  await pages.enqueue("pull_request", false, sha);
  const promotion = required(await pages.claim());
  expect(promotion).toMatchObject({
    kind: "pull_request",
    artifact: refreshedArtifact,
    report,
  });
  await pages.checkpoint(promotion, { status: "publishing", report: {} });
  expect(await usage()).toMatchObject({
    spentMicros: before.spentMicros + 2250,
    spentUnits: before.spentUnits + 2,
  });
  const manual = required((await writing.update(edit)).revisions[0]);
  await expect(pages.resume(promotion)).rejects.toMatchObject({
    code: "STALE_DRAFT",
  });
  await expect(
    pages.checkpoint(promotion, { status: "opened", report: {} }),
  ).rejects.toMatchObject({ code: "STALE_DRAFT" });
  expect(manual).toMatchObject({
    method: "manual",
    revision: 2,
    receipt: null,
    article: edited,
  });
  expect(manual.review?.status ?? "checking").toBe("checking");
  await expect(writing.update(approval)).rejects.toMatchObject({ status: 409 });
  await expect(writing.update(edit)).rejects.toMatchObject({ status: 409 });
  await expect(
    writing.update({ ...approval, revisionId: manual.id }),
  ).rejects.toMatchObject({ status: 409 });
  expect(await reviews.claim(draft.id)).toBeNull();
  const conflicted = required(await reviews.claim(manual.id));
  const overlap = check({ ...conflicted, others: [article] });
  expect(overlap.article).toEqual(article);
  expect(overlap.passes.at(-1)?.length).toBeGreaterThan(0);
  expect(await reviews.finish(conflicted, canonical, overlap)).toBe(true);
  const unchanged = await writing.report();
  expect(unchanged.revisions).toHaveLength(2);
  expect(unchanged.revisions[0]).toMatchObject({
    id: manual.id,
    article: edited,
    review: { status: "blocked", passes: overlap.passes },
  });
  await writing.update({ op: "recheck", revisionId: manual.id });
  const repair = required(await reviews.claim(manual.id));
  const result = check(repair);
  expect(result.article).toEqual(article);
  expect(result.passes[0]?.length).toBeGreaterThan(0);
  expect(result.passes.at(-1)).toEqual([]);
  expect(await reviews.finish(repair, canonical, { ...result, evidence })).toBe(
    true,
  );
  const saved = await writing.report();
  expect(saved.revisions).toHaveLength(3);
  const repaired = required(saved.revisions[0]);
  expect(repaired).toMatchObject({
    method: "repair",
    revision: 3,
    article,
    receipt: null,
    review: { status: "approval", canonical },
  });
  expect(repaired.review?.evidence).toEqual(evidence);
  expect(saved.revisions[1]?.review?.evidence).toBeUndefined();
  expect(saved.revisions[1]?.article).toEqual(edited);
  expect(saved.revisions[2]?.article).toEqual(article);
  expect(saved.spentMicros).toBe(receipt.costMicros);
  expect(await reviews.due()).not.toContain(manual.id);

  const revisedPages = publicationStore(api, owner, w, p, repaired.id, vault);
  await writing.update({ ...approval, revisionId: repaired.id });
  await revisedPages.enqueue("pull_request", false, sha);
  expect(await nextPageBuild(api)).toMatchObject({ revision: repaired.id });
  const ready = required(await revisedPages.claim());
  const opened = { pr: "https://github.com/studio/site/pull/7" };
  await revisedPages.checkpoint(ready, { status: "opened", report: opened });
  const recheck = { op: "recheck", revisionId: repaired.id } as const;
  await writing.update(recheck);
  expect(await revisedPages.get()).toMatchObject({
    status: "opened",
    report: opened,
  });
  const dateResearch = (date: string) =>
    db`update brief_research set sheet=jsonb_set(sheet,'{createdAt}',to_jsonb(${date}::text)) where brief_id=${repaired.briefId}`;
  await dateResearch(
    new Date(Date.parse(repaired.researchAt) + 1000).toISOString(),
  );
  await expect(
    revisedPages.enqueue("preview", false, sha),
  ).rejects.toMatchObject({ code: "STALE_DRAFT" });
  expect(await nextPageBuild(api)).toBeUndefined();
  expect(await revisedPages.get()).toMatchObject({
    status: "opened",
    report: opened,
  });
  await dateResearch(repaired.researchAt);
  for (let attempt = 0; attempt < 3; attempt++) {
    expect(await reviews.claim(repaired.id)).not.toBeNull();
    await expireLease(repaired.id);
  }
  expect(await reviews.claim(repaired.id)).toBeNull();
  expect(await reviews.due()).not.toContain(repaired.id);
  const stalled = required((await writing.report()).revisions[0]?.review);
  expect(stalled.status).toBe("blocked");
  expect(stalled.passes.at(-1)?.[0]).toContain("interrupted");
  await expect(
    writing.update({ ...approval, revisionId: repaired.id }),
  ).rejects.toMatchObject({ status: 409 });

  await writing.update(recheck);
  const running = required(await reviews.claim(repaired.id));
  const queue = contentQueueService(api, owner, w, p);
  const item = required((await queue.report()).items[0]);
  await queue.update({ op: "pause", id: item.id, revision: item.revision });
  expect(await reviews.finish(running, canonical, check(running))).toBe(false);
  await expireLease(repaired.id);
  expect(await reviews.due()).not.toContain(repaired.id);
  expect(await reviews.claim(repaired.id)).toBeNull();
}
