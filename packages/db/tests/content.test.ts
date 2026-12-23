import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import type { ConnectedRepository, GoogleProperty } from "@repo/contracts";
import {
  authSchema,
  contentService,
  crawlService,
  googleService,
  invalidateGithub,
  openDatabase,
  siteService,
  startWebsite,
  taskRunner,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";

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

test("verified sites can activate once and recover without retaining removed repository access", async () => {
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
      title: "Studio",
      canonical: url,
      language: "en",
      description: null,
      headings: [],
      purpose: "home",
      subject: "Studio",
      text: "Studio",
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
    await google.unlink(link);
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
