import { holdWriter } from "./writing-cadence";
import { verifySearchHealth } from "./verify-search-health";
import { verifyResearchCycles } from "./research-cycle";
import { projectCredential } from "./project-credential";
import { verifyAnalysis } from "./intelligence";
import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import type {
  ContentBrief,
  CurrentUser,
  ResearchPage,
  ResearchSheet,
  ConnectedRepository,
  GoogleProperty,
} from "@repo/contracts";
import {
  actionService,
  authSchema,
  contentQueueService,
  contentService,
  crawlService,
  dispatchWriting,
  googleService,
  insightService,
  invalidateGithub,
  openDatabase,
  projectModels,
  replenishContent,
  researchRunner,
  siteService,
  startWebsite,
  taskRunner,
  workspaceService,
  writingRunner,
  writingService,
  type Database,
} from "../src";
import { connect } from "../src/connection";
import { required } from "../src/tenant";
import { verifyEditorial } from "./editorial";

const repository: ConnectedRepository = {
  installationId: 455,
  repositoryId: 963,
  fullName: "studio/site",
  branch: "main",
  sha: "a".repeat(40),
  report: {
    status: "blog_required",
    reason: "No blog yet.",
    framework: "Next.js",
    packageManager: "bun",
    root: ".",
    layout: "Single app",
    format: "MDX",
    directory: null,
    styling: "Tailwind CSS",
    metadata: "Next.js metadata",
    media: "public",
    validation: ["build"],
    deployment: "Vercel",
    protectedBranch: false,
    identity: ["studio.example.org"],
    conflicts: [],
  },
};

function user(name: string) {
  const id = randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
}

type Scenario = "writing" | "editorial" | "cadence";

async function verifyWriting(
  db: ReturnType<typeof connect>,
  api: Database,
  worker: Database,
  owner: CurrentUser,
  admin: CurrentUser,
  brief: ContentBrief,
  scenario: Scenario,
) {
  const {
    workspaceId: w,
    projectId: p,
    id,
    policy: { grantId },
  } = brief;
  const writing = writingService(api, owner, w, p, true);
  const vault = randomBytes(32).toString("base64");
  expect((await writing.report()).available).toBe(false);
  const credential = await projectCredential(api, owner, w, p, "openai", vault);
  const jobs = writingRunner(worker, vault);
  expect(await writing.report()).toMatchObject({
    available: true,
    batchAvailable: true,
    estimate: {
      supplier: "openai",
      model: "GPT-5.4 mini",
      managed: 50_000,
      batch: 25_000,
    },
  });
  const once = {
    op: "once",
    method: "managed",
    grantId,
    requestId: randomUUID(),
  } as const;
  await expect(
    writingService(api, admin, w, p, true).update(once),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    writingService(api, owner, w, p, false).update(once),
  ).rejects.toMatchObject({ code: "WRITING_UNAVAILABLE" });
  await expect(writing.update(once)).rejects.toMatchObject({
    code: "NO_READY_BRIEF",
  });
  expect(await writing.report()).toMatchObject({
    mode: "off",
    runs: [],
    nextId: null,
  });

  await db`update brief_research set due_at=now() where brief_id=${id}`;
  const reader = researchRunner(worker);
  const job = required(await reader.claim(id));
  const createdAt = new Date().toISOString();
  const sources: ResearchPage[] = [
    {
      url: required(brief.destination),
      kind: "owned" as const,
      title: "Studio",
      text: [
        "Choose the portfolio builder from the project menu.",
        "Upload the photographs for your new portfolio.",
        "Select the first image visitors will see.",
        "Add captions to describe each photograph.",
        "Preview the completed portfolio on a phone.",
      ].join("\n"),
    },
    {
      url: "https://guide.example.org/portfolio",
      kind: "search" as const,
      title: "Portfolio composition",
      text: [
        "Choose a consistent theme for your portfolio.",
        "Start the sequence with a strong composition.",
        "Review each pair of photographs for visual balance.",
        "Avoid including several versions of the same scene.",
        "Finish with a memorable image that fits the theme.",
      ].join("\n"),
    },
    {
      url: "https://photography.example.net/sequence",
      kind: "search" as const,
      title: "Review a portfolio before sharing",
      text: [
        "Check that each image has a specific role in your story.",
        "Use transitions to guide the eye through a change in subject.",
        "Save a second arrangement before changing the first one.",
        "Evaluate the sequence at thumbnail size before publishing.",
        "Ask another viewer to tell you where the sequence feels confusing.",
      ].join("\n"),
    },
  ].map((source) => ({
    ...source,
    finalUrl: source.url,
    position: null,
    error: null,
    retrievedAt: createdAt,
  }));
  for (const page of sources)
    expect(await reader.step(job, null, page)).not.toBeNull();
  const evidence: ResearchSheet = {
    status: "ready",
    createdAt,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    sources,
    facts: sources.flatMap(({ url, kind, text }) =>
      text.split("\n").map((quote) => ({
        url,
        quote,
        kind: kind === "owned" ? ("step" as const) : ("guidance" as const),
      })),
    ),
    reasons: [],
    issues: [],
    contribution: "Show how to sequence photographs for a small portfolio.",
  };
  expect(await reader.finish(job, evidence)).toBe(true);
  expect((await writing.report()).nextId).toBeNull();
  await expect(writing.update(once)).rejects.toMatchObject({
    code: "NO_READY_BRIEF",
  });
  await db`update brief_research set due_at=now() where brief_id=${id}`;
  const refreshed = required(await reader.claim(id));
  expect(refreshed.previous?.facts).toEqual(evidence.facts);
  evidence.details = {
    search: "rankings",
    peopleAlsoAsk: [],
    relatedSearches: [],
    coverage: [],
    medianWords: null,
    gaps: [],
    pageText: required(sources[0]).text,
    reviews: [
      {
        problems: [],
        reason: "The plan addresses the missing portfolio sequence.",
      },
    ],
    plan: {
      title: "How to sequence photographs in the portfolio builder",
      description:
        "Arrange your portfolio photos to introduce the subject and keep a clear order throughout.",
      slug: "portfolio-builder-sequence",
      format: "Page improvement",
      intent: "portfolio builder",
      reader: "Photographers",
      voice: "Direct instructions",
      contribution: required(evidence.contribution),
      evidence: [1, 6],
      targetWords: 175,
      passage: required(evidence.facts[0]).quote,
      sections: [
        {
          heading: "Choose the opening photograph",
          purpose: "Establish the setting",
          factIds: [1, 2, 3, 6, 7],
        },
        {
          heading: "Check the sequence on a phone",
          purpose: "Check each transition",
          factIds: [4, 5, 8, 9, 10],
        },
      ],
      faq: [],
    },
  };
  expect(await reader.finish(refreshed, evidence)).toBe(true);
  expect((await writing.report()).nextId).toBe(id);
  if (scenario === "cadence") {
    const postSelectionFailure = async (runId: string) => {
      expect((await jobs.claim(runId))?.task?.brief.id).toBe(id);
      const receipt = {
        model: "gpt-5.4-mini",
        responseId: runId,
        inputTokens: 400,
        cachedTokens: 0,
        outputTokens: 100,
        costMicros: 800,
      };
      expect(
        await jobs.finish(
          runId,
          receipt,
          null,
          "The draft failed its evidence checks.",
          false,
        ),
      ).toBe(true);
    };
    const first = required((await writing.update(once)).runs[0]);
    await postSelectionFailure(first.id);
    const retry = required((await writing.report()).pace);
    expect(retry).toMatchObject({ quota: 1, count: 0, available: false });
    const tomorrow = new Date();
    tomorrow.setUTCHours(24, 0, 0, 0);
    expect(retry.nextAt).toBe(tomorrow.toISOString());
    const next = { ...once, requestId: randomUUID() };
    await expect(writing.update(next)).rejects.toMatchObject({
      code: "WRITING_INTERVAL",
    });
    const monthly = {
      ...once,
      op: "monthly",
      requestId: randomUUID(),
    } as const;
    expect((await writing.update(monthly)).runs).toHaveLength(1);
    const tick = async () => {
      await db`update writing_grants set next_at=now() where id=${monthly.requestId}`;
      await Promise.all([dispatchWriting(api), dispatchWriting(api)]);
      return writing.report();
    };
    expect((await tick()).runs).toHaveLength(1);
    await db`update writing_runs set created_at=now()-interval '1 day' where id=${first.id}`;
    const retryRun = required(
      (await tick()).runs.find((r) => r.status === "planned"),
    );
    await postSelectionFailure(retryRun.id);
    const blocked = await tick();
    expect(blocked.pace).toMatchObject({
      quota: 1,
      count: 1,
      available: false,
    });
    expect(blocked.runs).toHaveLength(2);
    await expect(writing.update(next)).rejects.toMatchObject({
      code: "WRITING_INTERVAL",
    });
    return;
  }
  if (scenario === "editorial") {
    const planned = required((await writing.update(once)).runs[0]);
    return verifyEditorial({
      db,
      api,
      worker,
      owner,
      admin,
      runId: planned.id,
      vault,
    });
  }
  const monthly = {
    ...once,
    op: "monthly",
    method: "batch",
    requestId: randomUUID(),
  } as const;
  expect((await writing.update(monthly)).runs).toHaveLength(1);
  const tick = async () => {
    await db`update writing_grants set next_at=now() where id=${monthly.requestId}`;
    await Promise.all([dispatchWriting(api), dispatchWriting(api)]);
  };
  await tick();
  await tick();
  const scheduled = await writing.report();
  expect(scheduled.runs).toHaveLength(1);
  const batch = required(scheduled.runs[0]);
  expect(batch).toMatchObject({
    method: "batch",
    briefId: id,
    status: "planned",
  });
  expect(scheduled.reservedMicros).toBe(25000);
  expect(scheduled.pace).toMatchObject({
    count: 1,
    quota: 1,
    available: false,
  });
  const resume = await holdWriter(api, owner, w, p);
  expect(await jobs.due()).not.toContain(batch.id);
  expect(await jobs.claim(batch.id)).toBeNull();
  expect((await writing.report()).runs[0]?.status).toBe("planned");
  await resume();
  expect(await jobs.due()).toContain(batch.id);
  const first = await jobs.claim(batch.id);
  expect(first?.task?.brief.id).toBe(id);
  expect(first?.key).toBe(credential.key);
  const batchId = "batch_" + randomUUID();
  expect(await jobs.register(batch.id, batchId)).toBe(true);
  expect(await jobs.register(batch.id, batchId)).toBe(false);
  expect(await jobs.register(batch.id, "batch_other")).toBe(false);
  await db`update writing_runs set next_at=now() where id=${batch.id}`;
  const resumeBatch = await holdWriter(api, owner, w, p);
  expect(await jobs.due()).toContain(batch.id);
  const restarted = openDatabase(readWorkerDatabaseConfig(process.env));
  try {
    const resumed = writingRunner(restarted, vault);
    expect(await resumed.claim(batch.id)).toMatchObject({
      method: "batch",
      key: credential.key,
      batchId,
      task: { brief: { id } },
    });
    expect(
      await resumed.finish(
        batch.id,
        null,
        null,
        "Batch expired without a response.",
        false,
      ),
    ).toBe(true);
    expect(await resumed.finish(batch.id, null, null, null, true)).toBe(false);
  } finally {
    await restarted.close();
  }
  await resumeBatch();
  await tick();
  expect((await writing.report()).runs).toMatchObject([
    { id: batch.id, status: "failed" },
  ]);
  expect((await writing.report()).reservedMicros).toBe(0);
  expect((await writing.report()).pace).toMatchObject({
    count: 0,
    available: true,
  });

  const models = projectModels(api, owner, { workspaceId: w, projectId: p });
  const sonnet = await projectCredential(api, owner, w, p, "anthropic", vault);
  const primary = { connectionId: sonnet.id, model: "claude-sonnet-4-6" };
  await models.save({ version: 0, roles: { writing: { primary } } });
  const updated = await writing.report();
  expect(updated.batchAvailable).toBe(false);
  expect(updated.estimate).toEqual({
    supplier: "anthropic",
    model: "Claude Sonnet 4.6",
    managed: 180_000,
    batch: undefined,
  });
  expect(updated.activeEstimate).toEqual(scheduled.estimate);
  await expect(
    writing.update({ ...monthly, requestId: randomUUID() }),
  ).rejects.toMatchObject({ code: "BATCH_UNAVAILABLE" });
  const active = await writing.update({ ...once, requestId: randomUUID() });
  expect(active.reservedMicros).toBe(updated.estimate!.managed);
  const selected = required(active.runs.find((r) => r.status === "planned"));
  await models.save({ version: 1, roles: {} });
  const current = await writing.report();
  expect(current.activeEstimate).toEqual(updated.estimate);
  expect(current.estimate).toEqual(scheduled.estimate);
  const startedDraft = await jobs.claim(selected.id);
  expect(startedDraft?.primary).toMatchObject(primary);
  expect(startedDraft?.key).toBe(sonnet.key);
  expect(
    await jobs.finish(
      selected.id,
      null,
      null,
      "No provider request sent.",
      false,
    ),
  ).toBe(true);

  const approvals = await Promise.all([
    writing.update(once),
    writing.update(once),
  ]);
  const run = required(approvals[0].runs.find((r) => r.status === "planned"));
  expect(approvals[1].runs).toEqual(approvals[0].runs);
  await expect(
    writing.update({ ...once, op: "monthly" }),
  ).rejects.toMatchObject({ code: "QUEUE_CHANGED" });
  await expect(
    writing.update({ ...once, requestId: randomUUID() }),
  ).rejects.toMatchObject({ code: "WRITING_ACTIVE" });
  expect((await writing.report()).reservedMicros).toBe(50000);
  expect((await writing.update({ op: "stop", grantId })).mode).toBe("off");
  expect(await jobs.claim(run.id)).toBeNull();
  expect((await writing.update(once)).mode).toBe("off");
  expect((await writing.report()).reservedMicros).toBe(0);

  const started = await writing.update({ ...once, requestId: randomUUID() });
  const send = required(started.runs.find((r) => r.status === "planned"));
  expect(await jobs.due()).toContain(send.id);
  const claimed = await Promise.all([jobs.claim(send.id), jobs.claim(send.id)]);
  expect(claimed.filter(Boolean)).toHaveLength(1);
  expect(claimed.find(Boolean)?.task).toMatchObject({
    brief: { id },
    company: "Studio",
    baseRevision: 0,
  });
  await db`update writing_runs set next_at=now() where id=${send.id}`;
  expect(await writingRunner(worker, vault).claim(send.id)).toBeNull();
  expect(await jobs.due()).not.toContain(send.id);
  expect(await writing.report()).toMatchObject({
    reservedMicros: 50_000,
    spentMicros: 0,
    revisions: [],
  });
  expect(
    (await writing.report()).runs.find((r) => r.id === send.id)?.status,
  ).toBe("uncertain");
  expect((await credential.service.get()).usage.spentMicros).toBe(0);
}

async function contentScenario(
  scenario: Scenario | "analysis" | "turnover" | "crawl",
) {
  const runtime = readDatabaseConfig(process.env);
  const background = readWorkerDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const value of [
    runtime.DATABASE_URL,
    background.DATABASE_URL,
    DATABASE_URL_UNPOOLED,
  ]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(value).hostname))
      throw new Error("Content fixtures require local PostgreSQL");
  }
  const db = connect(DATABASE_URL_UNPOOLED, 1);
  const api = openDatabase(runtime);
  const worker = openDatabase(background);
  const runner = taskRunner(worker);
  const owner = user("Owner"),
    admin = user("Admin"),
    viewer = user("Viewer");
  const org = workspaceService(api, owner);
  const hostname = "studio.example.org";
  const url = "https://" + hostname + "/";

  try {
    await api.db.insert(authSchema.user).values([owner, admin, viewer]);
    const { id: w } = await org.createWorkspace("Content");
    const [created, repeated] = await Promise.all([
      startWebsite(api, owner, w, hostname.toUpperCase()),
      startWebsite(api, owner, w, url + "?tracking=yes"),
    ]);
    const { projectId: p } = created;
    async function claim() {
      const [task] = await db<
        { id: string }[]
      >`select id from tasks where project_id=${p} and status='queued'`;
      const job = (await runner.leaseDeliveries()).find(
        (item) => item.taskId === task?.id,
      );
      if (!job || job.queue !== "website")
        throw new Error("Missing website job");
      expect(await runner.claim(job.taskId, "analysis")).toBeNull();
      expect(await runner.claim(job.taskId, "website")).toBe(1);
      return job.taskId;
    }

    expect(repeated).toEqual(created);
    expect(await startWebsite(api, owner, w, "www." + hostname)).toEqual(
      created,
    );
    expect(await org.listProjects(w)).toHaveLength(1);
    expect(
      await db`select id from tasks where project_id=${p} and kind='site_read'`,
    ).toHaveLength(1);
    const { id: other } = await org.createProject(w, "Other");
    for (const [member, role] of [
      [admin, "admin"],
      [viewer, "viewer"],
    ] as const) {
      const invitation = await org.invite(w, {
        email: member.email,
        role,
        projectIds: [p],
      });
      await workspaceService(api, member).accept(invitation.token);
    }
    const manager = contentService(api, admin, w, p);
    const reader = contentService(api, viewer, w, p);
    const main = contentService(api, owner, w, p);
    const empty = { repository: null, launch: "idle" } as const;
    expect(await main.get()).toEqual(empty);
    await expect(
      contentService(api, admin, w, other).get(),
    ).rejects.toMatchObject({ status: 404 });
    await expect(reader.connect(repository, null)).rejects.toMatchObject({
      status: 403,
    });
    await expect(reader.activate(repository)).rejects.toMatchObject({
      status: 403,
    });
    await expect(reader.disconnect(null)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      contentService(api, owner, w, other).connect(repository, null),
    ).rejects.toMatchObject({
      status: 404,
    });

    const site = siteService(api, owner, w, p);
    await expect(startWebsite(api, viewer, w, url)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      startWebsite(api, admin, w, "new.example.org"),
    ).rejects.toMatchObject({ status: 403 });
    expect(await startWebsite(api, admin, w, url)).toEqual(created);
    expect((await site.get())?.url).toBe(url);
    await runner.completeSite(await claim(), 1, {
      status: "ready",
      reason: null,
      originalUrl: url,
      finalUrl: url,
      canonicalUrl: url,
      name: "Studio",
      description: "Portfolio",
      language: "en",
      headings: ["Studio"],
      excerpt: "Portfolio",
      fingerprint: null,
      candidates: [],
    });
    expect((await site.get())?.profile).toMatchObject({
      company: "Studio",
      description: "Portfolio",
      reviewed: false,
    });
    await expect(
      manager.connect(
        {
          ...repository,
          report: { ...repository.report, status: "unrelated" },
        },
        null,
      ),
    ).rejects.toMatchObject({ code: "REPOSITORY_UNRELATED" });
    await manager.connect(repository, null);
    expect(await reader.get()).toEqual({ repository, launch: "idle" });
    expect(await contentService(api, owner, w, other).get()).toEqual(empty);
    const blocked = async (expected: ConnectedRepository) => {
      await expect(main.activate(expected)).rejects.toMatchObject({
        code: "CONTENT_NOT_READY",
      });
    };
    await blocked(repository);
    const proof = (await site.issue({ hostname, method: "dns" })).domains[0]!
      .challenge!;
    await site.request(proof.id);
    await runner.completeSite(await claim(), 1, { proof: "valid" });
    await blocked(repository);
    const scan = await claim();
    const input = await runner.siteInput(scan, 1);
    if (input?.kind !== "site_crawl") throw new Error("Missing website crawl");
    expect(input.repository).toBeUndefined();
    input.state.initialized = true;
    input.state.pages.push({
      url,
      title: "Studio Portfolio Builder",
      canonical: url,
      language: "en",
      description: null,
      headings: [],
      purpose: "home",
      subject: "Studio",
      text: "Studio is a portfolio builder for photographers.",
      fingerprint: "b".repeat(64),
      links: [],
      facts: [],
    });
    const pages = [
      "templates",
      "branding",
      "layout",
      "domain",
      "themes",
      "customization",
      "fonts",
    ];
    if (scenario === "turnover") {
      const homePage = required(input.state.pages[0]);
      for (const subject of pages) {
        const pageUrl = new URL(subject, url).href;
        homePage.links.push(pageUrl);
        input.state.pages.push({
          ...homePage,
          url: pageUrl,
          canonical: pageUrl,
          title: "Studio Portfolio " + subject,
          subject,
          purpose: "product",
          text:
            "Build your portfolio with Studio. Learn how to customize portfolio " +
            subject +
            ".",
          links: [],
          fingerprint: randomBytes(32).toString("hex"),
        });
      }
    }
    expect(await runner.saveCrawl(scan, 1, input.state, 0, true)).toBe(true);
    await blocked(repository);
    const google = googleService(
      api,
      owner,
      w,
      p,
      randomBytes(32).toString("base64"),
    );
    const grant = await google.connect(
      {
        subject: randomUUID(),
        email: owner.email,
        accessToken: randomUUID(),
        refreshToken: randomUUID(),
        expiresAt: new Date(Date.now() + 60000),
        services: ["search"],
        scopes: ["webmasters.readonly"],
      },
      ["search"],
    );
    const property: GoogleProperty = {
      service: "search",
      id: "sc-domain:example.org",
      name: "Studio",
      siteUrl: url,
      timeZone: "America/Los_Angeles",
      streamId: null,
    };
    const mismatch = await google.link(grant, {
      ...property,
      id: "sc-domain:other.example.org",
    });
    await blocked(repository);
    await google.unlink(mismatch);
    const link = await google.link(grant, property);
    const needsReview: ConnectedRepository = {
      ...repository,
      report: { ...repository.report, status: "attention" },
    };
    await main.connect(needsReview, repository);
    await blocked(needsReview);
    const stale = { status: 409, code: "GITHUB_CHANGED" };
    await expect(manager.activate(repository)).rejects.toMatchObject(stale);
    await expect(manager.disconnect(repository)).rejects.toMatchObject(stale);
    await expect(manager.connect(repository, null)).rejects.toMatchObject(
      stale,
    );
    await expect(manager.connect(repository, repository)).rejects.toMatchObject(
      stale,
    );
    expect((await main.get()).repository).toEqual(needsReview);
    await main.connect(repository, needsReview);
    const results = await Promise.all([
      main.activate(repository),
      manager.activate(repository),
    ]);
    expect(results.map((x) => x.launch)).toEqual(["queued", "queued"]);
    const job = await claim();
    expect(await runner.siteInput(job, 1)).toEqual({
      kind: "content_launch",
      repository,
    });
    await db`update tasks set lease_until=now()-interval '1 second' where id=${job}`;
    await runner.leaseDeliveries();
    await db`update tasks set next_attempt_at=now() where id=${job}`;
    expect(await runner.claim(job, "website")).toBe(2);
    expect(await runner.completeLaunch(job, 1, "revoked")).toBe(false);
    expect(await runner.completeLaunch(job, 2, "ready")).toBe(true);
    expect((await manager.connect(repository, repository)).launch).toBe(
      "completed",
    );
    expect((await main.activate(repository)).launch).toBe("completed");
    expect(
      await db`select id from tasks where project_id=${p} and kind='content_launch'`,
    ).toHaveLength(1);
    expect((await site.get())?.profile.reviewed).toBe(false);
    expect(await crawlService(api, owner, w, p).writingEvidence()).toEqual([]);
    await site.save({
      company: "Studio",
      market: "India",
      language: "en",
      timeZone: "Asia/Kolkata",
      reviewed: true,
      products: ["Studio Portfolio Builder"],
      description: "Studio is a portfolio builder for photographers.",
      exclusions: [],
      subdomains: [],
    });
    if (scenario === "crawl") {
      const recovered = input.state.pages;
      const crawls = crawlService(api, owner, w, p);
      async function rescan(reason: string | null, active: boolean) {
        await crawls.start();
        expect((await main.get()).launch).toBe(
          active ? "completed" : "cancelled",
        );
        const task = await claim();
        const scan = await runner.siteInput(task, 1);
        if (scan?.kind !== "site_crawl")
          throw new Error("Missing website rescan");
        expect(scan.repository).toEqual(active ? repository : undefined);
        expect(
          await runner.saveCrawl(
            task,
            1,
            {
              ...scan.state,
              initialized: true,
              pages: reason ? [] : recovered,
              skipped: reason ? [{ url, reason }] : [],
            },
            0,
            true,
          ),
        ).toBe(true);
      }
      await rescan("http_503", true);
      expect((await main.get()).launch).toBe("completed");
      expect(await crawls.get()).toMatchObject({
        status: "failed",
        pages: [{ url }],
        skipped: [{ url, reason: "http_503" }],
      });
      await rescan("robots_denied", true);
      expect((await main.get()).launch).toBe("cancelled");
      expect((await crawls.get()).pages).toEqual([]);
      await rescan("network_error", false);
      expect((await main.get()).launch).toBe("cancelled");
      expect((await crawls.get()).pages).toEqual([]);
      await rescan(null, false);
      expect((await main.get()).launch).toBe("completed");
      expect((await crawls.get()).pages).toHaveLength(1);
      return;
    }
    const query = "portfolio builder";
    await db`update property_links set date_from=current_date-27,date_to=current_date,pairs_from=current_date-27,pairs_to=current_date where id=${link}`;
    await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,published,clicks,impressions,position)
      select ${w},${p},${link},current_date-n,'totals','','',gen_random_uuid(),true,5,50,14 from generate_series(0,27) n`;
    await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,published,clicks,impressions,position)
      select ${w},${p},${link},current_date-n,'pairs',${query},${url},'usa','DESKTOP',gen_random_uuid(),true,(n<=3)::int,28,14 from generate_series(1,5) n`;
    const queue = contentQueueService(api, owner, w, p);
    const insights = insightService(api, owner, w, p);
    const actions = actionService(api, owner, w, p);
    const schedule = async () => {
      await db`update content_connections set queue_due_at=now() where launch_id=${job}`;
      return replenishContent(api, job);
    };
    const due = async () =>
      (
        await api.db.$client.query(
          "select 1 from pedicule.due_content() as job where job=$1",
          [job],
        )
      ).rowCount;
    expect(await due()).toBe(1);
    const concurrent = await Promise.all([
      replenishContent(api, job),
      replenishContent(api, job),
    ]);
    expect(concurrent.sort()).toEqual([0, 1]);
    expect(await schedule()).toBe(0);
    const report = await queue.report();
    expect(report).toMatchObject({ grantId: job, automation: "active" });
    if (scenario === "turnover") {
      await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,published,clicks,impressions,position)
      select ${w},${p},${link},current_date-n,'pairs',q,${url}||split_part(q,' ',2),'usa','DESKTOP',gen_random_uuid(),true,1,15,14
      from generate_series(1,5) n cross join unnest(array['portfolio templates','portfolio branding','portfolio layout','portfolio domain','portfolio themes','portfolio customization','portfolio fonts']) q`;
      expect(await schedule()).toBe(5);
      const reserve = async () =>
        (
          await db`select jsonb_array_length(idea_backlog) as total from content_connections where launch_id=${job}`
        )[0]?.total;
      const filled = (await queue.report()).items;
      expect(filled).toHaveLength(6);
      expect(await schedule()).toBe(0);
      expect(await reserve()).toBe(2);
      const third = required(filled[2]);
      const order = await queue.update({
        op: "down",
        id: third.id,
        revision: third.revision,
      });
      expect(order.items.map((r) => r.id)).toEqual(
        [0, 1, 3, 2, 4, 5].map((i) => filled[i]!.id),
      );
      const paused = required(filled[0]);
      await queue.update({
        op: "pause",
        id: paused.id,
        revision: paused.revision,
      });
      expect(await due()).toBe(1);
      expect(await replenishContent(api, job)).toBe(1);
      const research = researchRunner(worker);
      expect(await reserve()).toBe(1);
      const active = required(await research.claim(required(filled[1]).id));
      expect(
        await research.finish(active, {
          status: "insufficient",
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
          reasons: ["No supported facts."],
          sources: [],
          issues: [],
          facts: [],
          contribution: null,
        }),
      ).toBe(true);
      expect(await due()).toBe(1);
      expect(await replenishContent(api, job)).toBe(1);
      expect(await reserve()).toBe(0);
      const next = (await queue.report()).items;
      expect(next.filter((i) => i.phase === "queued")).toHaveLength(6);
      expect(next.filter((i) => i.phase === "blocked")).toHaveLength(1);
      expect(next.filter((i) => i.state === "paused")).toHaveLength(1);
      expect(new Set(next.map((i) => i.id)).size).toBe(8);
      expect(await schedule()).toBe(0);
      return;
    }
    if (scenario === "analysis") {
      await verifyAnalysis(api, worker, owner, admin, w, p, job);
      await verifyResearchCycles(api, worker, db, owner, admin, w, p, job);
      await verifySearchHealth(db, api, owner, admin, w, p, link);
      return;
    }
    expect(report.items).toHaveLength(1);
    const item = required(report.items[0]);
    expect(item).toMatchObject({
      country: "US",
      category: "improve",
      state: "selected",
    });
    const brief = await queue.brief(item.id);
    expect(brief).toMatchObject({
      id: item.id,
      projectId: p,
      workspaceId: w,
      destination: url,
      estimatedCostMicros: 0,
      policy: {
        grantId: job,
        repository: repository.fullName,
        sha: repository.sha,
        permission: "briefs_only",
      },
      topic: {
        action: "improve",
        questions: [],
        search: [
          {
            query,
            page: url,
            impressions: 140,
            days: 5,
            clicks: 3,
            position: 14,
          },
        ],
      },
      context: { questionCount: 0, keywordCount: 0, researchedAt: null },
    });
    expect(brief.outline.length).toBeGreaterThan(0);
    await expect(
      contentQueueService(api, owner, w, other).brief(item.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      contentQueueService(api, viewer, w, p).update({
        op: "revoke",
        grantId: job,
      }),
    ).rejects.toMatchObject({ status: 403 });
    const tracked = required((await actions.report()).actions[0]);
    expect(tracked).toMatchObject({
      id: item.actionId,
      status: "accepted",
      promptIds: [],
      pages: [url],
      criteria: brief.measurement,
      windowDays: 28,
      proposal: { id: item.proposalId, status: "accepted", destination: url },
    });
    const finding = required(tracked.proposal.findings[0]);
    expect(finding.rule).toBe("seo_content");
    expect(finding.evidence).toContainEqual(
      expect.objectContaining({
        kind: "search",
        market: "US",
        url,
        label: expect.stringContaining(query),
      }),
    );
    const refreshed = await insights.refresh();
    expect(refreshed.proposals).toContainEqual(tracked.proposal);
    expect(await queue.brief(item.id)).toEqual(brief);
    const research = researchRunner(worker);
    expect(item.research).toBe("pending");
    expect(await research.due()).toContain(item.id);
    const attempts = await Promise.all([
      research.claim(item.id),
      research.claim(item.id),
    ]);
    expect(attempts.filter(Boolean)).toHaveLength(1);
    const first = required(attempts.find(Boolean));
    expect(first.brief).toEqual(brief);
    expect((await queue.report()).items[0]?.research).toBe("researching");
    expect(await research.due()).not.toContain(item.id);
    const page: ResearchPage = {
      url,
      finalUrl: url,
      kind: "owned",
      position: null,
      title: "Photo studio",
      retrievedAt: new Date().toISOString(),
      error: null,
      text: "Upload a product photo to start the editor.",
    };
    expect(await research.step(first, url, null)).toEqual({ page: null });
    expect(await research.step(first, null, page)).not.toBeNull();
    await db`update brief_research set due_at=now()-interval '1 second' where brief_id=${item.id}`;
    const resumedJob = required(await researchRunner(worker).claim(item.id));
    expect(resumedJob.lease).not.toBe(first.lease);
    expect(await research.step(first, null, page)).toBeNull();
    expect(await research.step(resumedJob, url, null)).toEqual({ page });
    const sheet: ResearchSheet = {
      status: "insufficient",
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      facts: [{ quote: page.text, url, kind: "step" }],
      reasons: ["Only one source."],
      issues: [],
      sources: [page],
      contribution: null,
    };
    expect(
      await research.finish(resumedJob, {
        ...sheet,
        status: "ready",
        reasons: [],
      }),
    ).toBe(false);
    expect(
      await research.finish(resumedJob, {
        ...sheet,
        facts: [
          {
            quote: "This editor supports instant 3D reconstruction.",
            url,
            kind: "capability",
          },
        ],
      }),
    ).toBe(false);
    expect(await research.finish(resumedJob, sheet)).toBe(true);
    const saved = await queue.brief(item.id);
    expect(saved.research?.status).toBe("insufficient");
    expect(saved.research?.sources[0]).not.toHaveProperty("text");
    expect(saved.research?.facts[0]?.quote).toBe(page.text);
    expect((await queue.report()).items[0]?.research).toBe("insufficient");
    await expect(
      contentQueueService(api, owner, w, other).brief(item.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      api.db.$client.query("select * from research_pages"),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      api.db.$client.query("select pedicule.claim_research($1)", [item.id]),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await research.claim(item.id)).toBeNull();
    expect(await research.finish(first, sheet)).toBe(false);
    await verifyWriting(db, api, worker, owner, admin, brief, scenario);
    if (scenario !== "writing") return;
    await db`update brief_research set due_at=now()-interval '1 second', sheet=jsonb_set(sheet,'{expiresAt}',to_jsonb(now()-interval '1 second')) where brief_id=${item.id}`;
    await db`update research_pages set expires_at=now()-interval '1 second' where grant_id=${job}`;
    expect((await queue.report()).items[0]?.research).toBe("expired");
    const renewed = required(await research.claim(item.id));
    expect(await research.step(renewed, url, null)).toEqual({ page: null });
    const profile = required(await site.get()).profile;
    const privatePage = {
      ...page,
      url: url + "private",
      finalUrl: url + "private",
    };
    expect(await research.step(renewed, null, privatePage)).not.toBeNull();
    await site.save(profile);
    expect(await research.step(renewed, privatePage.url, null)).toEqual({
      page: privatePage,
    });
    await site.save({ ...profile, exclusions: ["/private"] });
    expect((await queue.brief(item.id)).research).toBeUndefined();
    expect((await queue.report()).items[0]?.research).toBe("pending");
    await site.save(profile);
    expect(await research.step(renewed, null, privatePage)).toBeNull();
    const currentJob = required(await research.claim(item.id));
    expect(await research.step(currentJob, privatePage.url, null)).toEqual({
      page: null,
    });
    await queue.update({ op: "pause", id: item.id, revision: item.revision });
    const paused = required((await actions.report()).actions[0]);
    expect(paused.status).toBe("paused");
    expect(await research.step(currentJob, null, page)).toBeNull();
    await queue.update({ op: "revoke", grantId: job });
    expect((await queue.report()).automation).toBe("revoked");
    expect(await research.finish(currentJob, sheet)).toBe(false);
    expect(await schedule()).toBe(0);
    expect(await due()).toBe(0);
    await expect(
      queue.update({ op: "resume", id: item.id, revision: paused.revision }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      actions.update(item.actionId, {
        op: "resume",
        revision: paused.revision,
      }),
    ).rejects.toMatchObject({ status: 409 });
    await queue.update({ op: "enable", grantId: job });
    expect((await queue.report()).automation).toBe("active");
    const resumed = await actions.update(item.actionId, {
      op: "resume",
      revision: paused.revision,
    });
    expect(resumed.status).toBe("accepted");
    const selected = required((await queue.report()).items[0]);
    expect(selected.state).toBe("selected");
    await queue.update({
      op: "dismiss",
      id: item.id,
      revision: selected.revision,
    });
    expect(await schedule()).toBe(0);
    expect((await actions.report()).actions).toHaveLength(0);
    expect((await queue.report()).items).toMatchObject([
      { id: item.id, state: "dismissed" },
    ]);
    expect(
      (await insights.refresh()).proposals.some(
        (p) => p.id === item.proposalId,
      ),
    ).toBe(false);
    expect(
      await db<
        { id: string }[]
      >`select id from content_briefs where project_id=${p}`,
    ).toEqual([{ id: item.id }]);
    await google.unlink(link);
    expect(await schedule()).toBe(0);
    expect((await queue.report()).automation).toBe("inactive");
    expect((await main.get()).launch).toBe("cancelled");
    await blocked(repository);

    await google.link(grant, { ...property, id: url });
    const next = { ...repository, sha: "b".repeat(40) };
    await main.connect(next, repository);
    await expect(main.activate(repository)).rejects.toMatchObject(stale);
    expect((await main.activate(next)).launch).toBe("queued");
    const changed = await claim();
    expect(await runner.completeLaunch(changed, 1, "changed")).toBe(true);
    const updated = (await main.get()).repository;
    if (!updated) throw new Error("Missing repository");
    expect(updated.report.status).toBe("attention");
    await blocked(updated);
    await main.connect(repository, updated);
    await main.activate(repository);
    const running = await claim();
    expect(await invalidateGithub(api, 455, [777])).toBe(0);
    expect(await invalidateGithub(api, 456, null)).toBe(0);
    expect(await invalidateGithub(api, 455, [963])).toBe(1);
    expect(await replenishContent(api, job)).toBe(0);
    expect((await queue.report()).automation).toBe("inactive");
    expect(await invalidateGithub(api, 455, [963])).toBe(0);
    expect(await runner.completeLaunch(running, 1, "ready")).toBe(false);
    await expect(main.connect(next, repository)).rejects.toMatchObject(stale);
    await expect(main.activate(repository)).rejects.toMatchObject(stale);
    expect(await main.get()).toEqual(empty);
    await main.connect(repository, null);
    await main.activate(repository);
    expect(await runner.completeLaunch(await claim(), 1, "revoked")).toBe(true);
    expect(await reader.get()).toEqual(empty);
    await main.connect(repository, null);
    await main.activate(repository);
    const last = await claim();
    await google.invalidate(grant);
    expect(await runner.completeLaunch(last, 1, "ready")).toBe(false);
    expect((await main.get()).launch).toBe("cancelled");
    expect(await invalidateGithub(api, 455, null)).toBe(1);
    await main.connect(repository, null);
    const updates = await Promise.allSettled([
      main.connect(next, repository),
      manager.connect(needsReview, repository),
    ]);
    expect(
      updates.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      updates.find((result) => result.status === "rejected"),
    ).toMatchObject({ reason: stale });
    const current = (await main.get()).repository;
    expect(await manager.disconnect(current)).toEqual(empty);
    await expect(main.connect(repository, current)).rejects.toMatchObject(
      stale,
    );
    expect(await main.get()).toEqual(empty);
  } finally {
    await db`delete from "user" where id in (${owner.id},${admin.id},${viewer.id})`;
    await Promise.all([api.close(), worker.close(), db.close()]);
  }
}

test(
  "verified sites activate once, prepare one Google-only brief and stop work after access is removed",
  () => contentScenario("writing"),
  30_000,
);

test(
  "editorial checks protect draft revisions, repair unsupported prices and invalidate approvals on edit",
  () => contentScenario("editorial"),
  30_000,
);
test(
  "analysis reserves atomically, respects project permissions, checkpoints responses and stops on uncertain charges",
  () => contentScenario("analysis"),
  30000,
);

test(
  "a full backlog automatically admits a seventh and eighth brief after paused and blocked work",
  () => contentScenario("turnover"),
  30_000,
);

test(
  "temporary outages keep approved crawl data while access restrictions suspend work until a successful rescan",
  () => contentScenario("crawl"),
  30000,
);

test(
  "paid failures allow one next-day retry and both immediate and ongoing writing respect the weekly limit",
  () => contentScenario("cadence"),
  30000,
);
