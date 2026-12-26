import { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  linkCandidates,
  setupRepository,
  websiteInventory,
  type RepositoryInspection,
} from "@repo/contracts";
import {
  authSchema,
  claimInventories,
  inventoryRunner,
  inventoryService,
  openDatabase,
  setupService,
  siteService,
  workspaceService,
  type InventoryEvent,
  type InventoryReader,
} from "@repo/db";
import {
  buildDigest,
  crawlBatch,
  repositoryCrawl,
  type CrawlCursor,
} from "../src/website/crawl";
import { html, missing, serveSite } from "./crawl-fixture";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const raw of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(raw).hostname))
    throw new Error("Inventory tests require local PostgreSQL");
}
const sql = new SQL(DATABASE_URL_UNPOOLED, {
  max: 1,
  prepare: false,
  tls: { rejectUnauthorized: false },
});
const db = openDatabase(config);
const owner = {
  id: randomUUID(),
  name: "Publisher",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const org = workspaceService(db, owner);
const url = "https://studio.example.org/";
beforeAll(async () => {
  await db.db.insert(authSchema.user).values(owner);
});
afterAll(async () => {
  await sql`delete from "user" where id=${owner.id}`;
  await Promise.all([db.close(), sql.close()]);
});

async function setup(
  server: Awaited<ReturnType<typeof serveSite>>,
  repository: InventoryReader["repository"],
) {
  const workspaceId = (await org.createWorkspace("Learning")).id;
  const projectId = (await org.createProject(workspaceId, "Studio")).id;
  const scope = { workspaceId, projectId };
  const site = siteService(db, owner, workspaceId, projectId);
  await site.add({ url });
  await site.issue({ hostname: new URL(url).hostname, method: "dns" });
  expect(await claimInventories(db, scope)).toEqual([]);
  await sql`update verification_challenges set checked_at=now(), verified_at=now() where project_id=${projectId}`;
  const service = inventoryService(db, owner, scope);
  const reader: InventoryReader = {
    read: (site, exclusions, cursor) =>
      crawlBatch(
        site,
        exclusions,
        cursor as CrawlCursor | null,
        server.network,
      ),
    digest: buildDigest,
    ...(repository ? { repository } : {}),
  };
  const { advance } = inventoryRunner(db, undefined, reader);
  async function claim() {
    const events = await claimInventories(db, scope);
    expect(events).toHaveLength(1);
    expect(await claimInventories(db, scope)).toEqual([]);
    return events[0]!;
  }
  async function complete(event: InventoryEvent) {
    for (let i = 0; i < 30; i++) {
      if ((await advance(event)) === "done") return current();
      event = { ...event, checkpoint: event.checkpoint + 1 };
    }
    throw new Error("Inventory never reached a terminal state");
  }
  async function rescan() {
    await service.start();
    return complete(await claim());
  }
  async function current() {
    return websiteInventory.parse(await service.get());
  }
  async function expire() {
    await sql`update site_inventories set next_at=now() - interval '1 minute' where project_id=${projectId}`;
  }
  return { service, claim, complete, rescan, advance, current, expire, scope };
}

test("rescans version changed pages, resume expired leases and retain the last report through failed reads", async () => {
  let price = 39;
  let offline = false;
  let denied = false;
  const server = await serveSite(({ pathname }) => {
    if (pathname === "/robots.txt")
      return denied ? new Response("User-agent: *\nDisallow: /") : missing();
    if (offline) return new Response(null, { status: 503 });
    if (pathname === "/")
      return html(
        '<h1>Studio</h1><a href="/pricing">Pricing</a><a href="/courses">All courses</a>',
      );
    if (pathname === "/pricing")
      return html(`<h1>Pricing</h1><p>Lessons from $${price} per hour.</p>`);
    if (pathname === "/courses")
      return html('<h1>Courses</h1><a href="/courses/sewing">Sewing</a>');
    if (pathname === "/courses/sewing") return html("<h1>Sewing</h1>");
    return missing();
  });
  try {
    const flow = await setup(server, undefined);
    const first = await flow.complete(await flow.claim());
    expect(first.status).toBe("completed");
    expect(first.snapshot?.digest.totalPages).toBe(4);
    expect(
      first.snapshot?.pages.every((p) => p.version === 1 && p.change === "new"),
    ).toBe(true);
    expect(first.profileStatus).toBe("unavailable");

    price = 49;
    await flow.service.start();
    const event = await flow.claim();
    let interrupted = event;
    for (let i = 0; i < 10; i++) {
      expect(await flow.advance(interrupted)).toBe("read");
      const progress = await flow.current();
      expect(progress.snapshot).toEqual(first.snapshot);
      if (progress.processed >= 3) break;
      interrupted = { ...interrupted, checkpoint: interrupted.checkpoint + 1 };
    }
    expect((await flow.current()).processed).toBe(3);
    await flow.expire();
    const resumed = await flow.claim();
    expect(resumed.id).toBe(event.id);
    expect(resumed.delivery).not.toBe(event.delivery);
    expect(resumed.checkpoint).toBe(interrupted.checkpoint + 1);
    expect(await flow.advance(interrupted)).toBe("done");
    const refreshed = await flow.complete(resumed);
    expect(
      refreshed.snapshot?.pages.find((p) => p.url === url + "pricing"),
    ).toMatchObject({
      version: 2,
      change: "changed",
      sample: expect.stringContaining("$49"),
    });
    expect(
      refreshed.snapshot?.pages.filter(
        (p) => p.version === 1 && p.change === "unchanged",
      ),
    ).toHaveLength(3);
    expect(
      server.requests.filter((path) => path === url + "pricing"),
    ).toHaveLength(2);

    await flow.service.start();
    let active = await flow.claim();
    for (let i = 0; i < 10 && !(await flow.current()).processed; i++) {
      expect(await flow.advance(active)).toBe("read");
      active = { ...active, checkpoint: active.checkpoint + 1 };
    }
    expect((await flow.current()).processed).toBe(1);
    denied = true;
    const blocked = await flow.complete(active);
    expect(blocked.error).toBe("SITE_BLOCKED");
    expect(blocked.snapshot).toEqual(refreshed.snapshot);
    denied = false;
    offline = true;
    let retry = await flow.rescan();
    expect(retry.status).toBe("queued");
    expect(retry.error).toBe("READ_FAILED");
    for (let i = 0; i < 10 && retry.status === "queued"; i++) {
      expect(retry.snapshot).toEqual(refreshed.snapshot);
      expect(await claimInventories(db, flow.scope)).toEqual([]);
      await flow.expire();
      retry = await flow.complete(await flow.claim());
    }
    expect(retry.status).toBe("failed");
    expect(retry.snapshot).toEqual(refreshed.snapshot);
    expect(await claimInventories(db, flow.scope)).toEqual([]);
    offline = false;
    await flow.expire();
    const restored = await flow.complete(await flow.claim());
    expect(restored.status).toBe("completed");
    expect(
      restored.snapshot?.pages.find((p) => p.url === url + "pricing"),
    ).toMatchObject({ version: 2, change: "unchanged" });
  } finally {
    await server.close();
  }
}, 15000);

test("an unavailable page leaves the link pool and only a confirmed removal marks it gone", async () => {
  let status = 200;
  const server = await serveSite(({ pathname }) => {
    if (pathname === "/")
      return html('<title>Studio</title><a href="/pricing">Pricing</a>');
    if (pathname !== "/pricing") return missing();
    return status === 200
      ? html("<title>Current fees</title><h1>Pricing</h1>")
      : new Response(null, { status });
  });
  try {
    const flow = await setup(server, undefined);
    const first = await flow.complete(await flow.claim());
    expect(linkCandidates(first.snapshot!.pages).map((p) => p.url)).toContain(
      url + "pricing",
    );
    status = 503;
    const partial = await flow.rescan();
    expect(partial.skipped).toContainEqual({
      url: url + "pricing",
      reason: "http_503",
    });
    expect(partial.snapshot!.removed).toEqual([]);
    expect(linkCandidates(partial.snapshot!.pages).map((p) => p.url)).toEqual([
      url,
    ]);
    status = 200;
    const restored = await flow.rescan();
    expect(
      linkCandidates(restored.snapshot!.pages).map((p) => p.url),
    ).toContain(url + "pricing");
    expect(
      restored.snapshot!.pages.find((p) => p.url === url + "pricing"),
    ).toMatchObject({ version: 1, change: "unchanged" });
    status = 410;
    const removed = await flow.rescan();
    expect(removed.snapshot!.removed).toEqual([url + "pricing"]);
  } finally {
    await server.close();
  }
}, 15000);

test("an authorized source supplies evidence during an outage and cannot override a robots refusal", async () => {
  let denied = false;
  const server = await serveSite(({ pathname }) => {
    if (pathname === "/robots.txt")
      return denied ? new Response("User-agent: *\nDisallow: /") : missing();
    return new Response(null, { status: 503 });
  });
  const root = await mkdtemp(join(tmpdir(), "inventory-"));
  try {
    const folder = "apps/studio";
    const directory = join(root, folder);
    await mkdir(directory, { recursive: true });
    await writeFile(join(root, "index.html"), "<title>Other project</title>");
    const files = [
      ["README.md", "Internal build setup"],
      ["index.html", "<title>Studio</title><h1>Sewing lessons</h1>"],
      ["sewing.md", "---\ntitle: Sewing\n---\nBeginner lessons in person."],
    ] as const;
    for (const [name, text] of files)
      await writeFile(join(directory, name), text);
    const repository = setupRepository.parse({
      ownerId: owner.id,
      login: "publisher",
      githubUserId: randomInt(1, 2 ** 31),
      installationId: randomInt(1, 2 ** 31),
      repositoryId: randomInt(1, 2 ** 31),
      fullName: "publisher/studio",
      branch: "main",
      sha: createHash("sha1").update(JSON.stringify(files)).digest("hex"),
      canPublish: false,
    });
    const reads: string[] = [];
    const flow = await setup(server, async (repo, app, site, exclusions) => {
      reads.push(app);
      expect(repo).toEqual(repository);
      expect(app).toBe(folder);
      const source = join(root, app);
      return repositoryCrawl(site, exclusions, {
        files: files.map(([path, text]) => ({
          path,
          size: Buffer.byteLength(text),
        })),
        read: (path) => readFile(join(source, path), "utf8"),
      });
    });
    const store = setupService(db, owner, flow.scope);
    const inspection: RepositoryInspection = {
      sha: repository.sha,
      site: url,
      inspectedAt: new Date().toISOString(),
      files: files.length,
      excluded: 0,
      pages: 0,
      deployments: 0,
      proposal: null,
      implementation: null,
      preview: null,
      identity: {
        verdict: "match",
        root: folder,
        candidates: [folder],
        signals: ["Site address"],
        assets: { named: 0, found: 0 },
      },
    };
    async function bind(result: RepositoryInspection | null) {
      await store.bind(repository, { expected: null });
      if (!result) return;
      const job = (await store.current()).setup.githubJob;
      if (!job) throw new Error("Missing repository inspection job");
      await store.bind(repository, {
        expected: repository,
        completed: {
          job,
          review: {
            inspection: result,
            verdict: result.identity.verdict === "match" ? "match" : "unknown",
            named: 0,
            found: 0,
            matches: 1,
            previous: null,
          },
        },
      });
    }
    async function unavailable() {
      const scan = await flow.rescan();
      expect(scan).toMatchObject({
        status: "queued",
        error: "READ_FAILED",
        snapshot: null,
      });
      expect(reads).toEqual([]);
      await flow.service.cancel(scan.id);
    }
    await unavailable();
    for (const result of [
      null,
      { ...inspection, sha: "" },
      {
        ...inspection,
        sha: createHash("sha1").update("prior version").digest("hex"),
      },
      { ...inspection, site: url + "other/" },
      { ...inspection, proposal: url + "pending/" },
      {
        ...inspection,
        identity: { ...inspection.identity, verdict: "unknown" as const },
      },
      { ...inspection, identity: { ...inspection.identity, root: null } },
    ]) {
      if (result && (result.site !== url || result.sha !== repository.sha))
        await expect(bind(result)).rejects.toMatchObject({
          code: "SETUP_CHANGED",
        });
      else await bind(result);
      await unavailable();
      await store.repository(null);
    }
    await bind(inspection);
    const first = await flow.rescan();
    expect(reads).toEqual([folder]);
    expect(first.status).toBe("completed");
    expect(first.snapshot?.source).toBe("repo");
    expect(first.snapshot?.digest.source).toBe("repo");
    expect(first.snapshot?.pages).toHaveLength(2);
    expect(first.snapshot?.pages.find((p) => p.url === url)).toMatchObject({
      exact: true,
      title: "Studio",
    });
    expect(
      first.snapshot?.pages.find((p) => p.title === "Sewing"),
    ).toMatchObject({ exact: false });
    denied = true;
    reads.length = 0;
    server.requests.length = 0;
    const blocked = await flow.rescan();
    expect(blocked.status).toBe("failed");
    expect(blocked.error).toBe("SITE_BLOCKED");
    expect(blocked.snapshot).toEqual(first.snapshot);
    expect(server.requests).toEqual([url + "robots.txt"]);
    expect(reads).toEqual([]);
    await sql`update verification_challenges set verified_at=null where project_id=${flow.scope.projectId}`;
    await flow.expire();
    expect(await claimInventories(db, flow.scope)).toEqual([]);
    expect(await flow.service.get()).toBeNull();
  } finally {
    await Promise.all([
      server.close(),
      rm(root, { force: true, recursive: true }),
    ]);
  }
}, 15000);
