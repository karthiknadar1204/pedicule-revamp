import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import type {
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
  googleService,
  insightService,
  invalidateGithub,
  openDatabase,
  replenishContent,
  researchRunner,
  siteService,
  startWebsite,
  taskRunner,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { required } from "../src/tenant";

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

test("verified sites activate once, prepare one Google-only brief and stop work after access is removed", async () => {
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
    const query = "portfolio builder";
    await db`update property_links set date_from=current_date-27,date_to=current_date where id=${link}`;
    await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,published,clicks,impressions,position)
      values (${w},${p},${link},current_date-1,'pairs',${query},${url},'usa','DESKTOP',${randomUUID()},true,3,140,7)`;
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
          { query, page: url, impressions: 140, clicks: 3, position: 7 },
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
}, 30_000);
