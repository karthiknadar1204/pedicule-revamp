import { expect, test } from "bun:test";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import { sql } from "drizzle-orm";
import {
  authSchema,
  openDatabase,
  monitoringAllowed,
  reportService,
  investigationService,
  siteService,
  crawlService,
  taskRunner,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { setScope } from "../src/tenant";

function actor(name: string) {
  const id = crypto.randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
}

test("only managers can read drafts and only a current proof enables its exact hostname", async () => {
  const config = readDatabaseConfig(process.env);
  const workerConfig = readWorkerDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [
    config.DATABASE_URL,
    workerConfig.DATABASE_URL,
    DATABASE_URL_UNPOOLED,
  ]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Site fixtures require local PostgreSQL");
  }
  const db = connect(DATABASE_URL_UNPOOLED, 1);
  const api = openDatabase(config);
  const worker = openDatabase(workerConfig);
  const runner = taskRunner(worker);
  const owner = actor("Owner");
  const admin = actor("Admin");
  const editor = actor("Editor");
  const agency = workspaceService(api, owner);
  const hostname = "studio.example.org";
  const url = "https://" + hostname + "/";

  async function claim() {
    const [job] = await runner.leaseDeliveries();
    if (!job || job.queue !== "website") throw new Error("Missing website job");
    expect(await runner.claim(job.taskId, "analysis")).toBeNull();
    expect(await runner.claim(job.taskId, "website")).toBe(1);
    return job.taskId;
  }

  async function preview() {
    const id = await claim();
    expect(await runner.siteInput(id, 1)).toEqual({ kind: "site_read", url });
    expect(
      await runner.completeSite(id, 1, {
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
      }),
    ).toBe(true);
  }

  try {
    await api.db.insert(authSchema.user).values([owner, admin, editor]);
    const { id: w } = await agency.createWorkspace("Sites");
    const { id: p } = await agency.createProject(w, "Studio");
    const other = await agency.createProject(w, "Other");
    for (const [person, role] of [
      [admin, "admin"],
      [editor, "editor"],
    ] as const) {
      const invitation = await agency.invite(w, {
        email: person.email,
        role,
        projectIds: [p],
      });
      await workspaceService(api, person).accept(invitation.token);
    }
    const manager = siteService(api, admin, w, p);
    const reader = siteService(api, editor, w, p);
    await expect(
      siteService(api, admin, w, other.id).get(),
    ).rejects.toMatchObject({ status: 404 });
    await manager.add({ url });
    await preview();
    const profile = {
      company: "Edited Studio",
      market: "India",
      timeZone: "Asia/Kolkata",
      language: "en",
      description: "",
      exclusions: [],
      products: ["Reports"],
      subdomains: ["docs." + hostname],
      reviewed: false,
    };
    await manager.save(profile);
    const [pending, repeated] = await Promise.all([
      manager.issue({ hostname, method: "dns" }),
      manager.issue({ hostname: hostname.toUpperCase(), method: "dns" }),
    ]);
    const proof = pending.domains[0]!.challenge!;
    expect(repeated.domains[0]!.challenge).toEqual(proof);
    expect(pending.read?.name).toBe("Studio");
    expect(await reader.get()).toBeNull();
    await expect(reader.request(proof.id)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      siteService(api, owner, w, other.id).request(proof.id),
    ).rejects.toMatchObject({ status: 404 });
    await api.db.transaction(async (tx) => {
      await setScope(tx, editor.id, w, p, "");
      const { rows } = await tx.execute(sql`select project_id from site_profiles
        union all select project_id from products union all select project_id from project_domains
        union all select project_id from site_reads union all select project_id from verification_challenges`);
      expect(rows).toHaveLength(0);
    });
    await expect(
      api.db.transaction(async (tx) => {
        await setScope(tx, admin.id, w, p, "");
        await tx.execute(
          sql`update verification_challenges set verified_at=now() where id=${proof.id}`,
        );
      }),
    ).rejects.toMatchObject({ cause: { code: "42501" } });
    await manager.save({ ...profile, reviewed: true });
    const { snapshotId } = await reportService(api, editor, w, p).report({
      from: "2026-02-01",
      to: "2026-02-01",
      timeZone: "UTC",
    });
    const audits = investigationService(api, admin, w, p);
    const editorAudits = investigationService(api, editor, w, p);
    const inspect = {
      url,
      market: profile.market,
      requestKey: crypto.randomUUID(),
    };
    expect((await editorAudits.get(snapshotId)).inventory).toMatchObject([
      { url, owned: true, status: "unread" },
    ]);
    await expect(
      editorAudits.inspect(snapshotId, inspect),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      investigationService(api, owner, w, other.id).get(snapshotId),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      audits.inspect(snapshotId, { ...inspect, url: url + "unobserved" }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      audits.inspect(snapshotId, { ...inspect, market: "Canada" }),
    ).rejects.toMatchObject({ status: 400 });
    const job = await audits.inspect(snapshotId, inspect);
    expect(await audits.inspect(snapshotId, inspect)).toEqual(job);
    await expect(
      audits.inspect(snapshotId, {
        ...inspect,
        requestKey: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await claim()).toBe(job.id);
    expect(await runner.siteInput(job.id, 1)).toMatchObject({
      kind: "page_audit",
      page: {
        url,
        owned: true,
        company: profile.company,
        products: profile.products,
      },
    });
    expect((await editorAudits.get(snapshotId)).inventory[0]?.status).toBe(
      "running",
    );
    await manager.save({ ...profile, reviewed: false });
    expect(await runner.siteInput(job.id, 1)).toBeNull();
    expect(await runner.completeSite(job.id, 1, null)).toBe(false);
    await manager.save({ ...profile, reviewed: true });
    expect((await editorAudits.get(snapshotId)).inventory[0]?.status).toBe(
      "cancelled",
    );

    const check = async (result: "valid" | "missing") => {
      await manager.request(proof.id);
      const id = await claim();
      expect(await runner.siteInput(id, 1)).toEqual({
        kind: "verification",
        hostname,
        method: "dns",
        value: proof.value,
      });
      expect(await runner.completeSite(id, 1, { proof: result })).toBe(true);
    };
    await agency.updateProject(w, p, { scheduled: true });
    const [entry] = await db<
      { id: string }[]
    >`select id from project_service_grants where workspace_id=${w} and project_id=${p}`;
    const grant = { workspaceId: w, projectId: p, grantId: entry!.id };
    expect(await monitoringAllowed(worker, grant, hostname)).toBe(false);
    const crawls = crawlService(api, admin, w, p);
    const readonlyCrawls = crawlService(api, editor, w, p);
    await expect(crawls.start()).rejects.toMatchObject({
      code: "DOMAIN_UNVERIFIED",
    });
    await check("valid");
    const scan = await claim();
    const initial = await runner.siteInput(scan, 1);
    if (initial?.kind !== "site_crawl")
      throw new Error("Missing initial crawl");
    expect((await crawls.start()).status).toBe("running");
    await expect(readonlyCrawls.start()).rejects.toMatchObject({ status: 403 });
    await expect(
      crawlService(api, editor, w, other.id).get(),
    ).rejects.toMatchObject({ status: 404 });
    const state = initial.state;
    state.initialized = true;
    state.pending = [{ url: url + "pricing", depth: 1 }];
    state.pages.push({
      url,
      title: "Studio",
      canonical: url,
      language: "en",
      description: null,
      headings: [],
      purpose: "home",
      subject: "Studio",
      text: "Create reports.",
      fingerprint: "a".repeat(64),
      links: [url + "pricing"],
      facts: [
        {
          source: url,
          kind: "feature",
          value: "reports",
          evidence: "Create reports.",
        },
        {
          source: url,
          kind: "pricing",
          value: "Free",
          evidence: "Free forever.",
        },
      ],
    });
    expect(await runner.saveCrawl(scan, 1, state, 0, false)).toBe(true);
    expect(await crawls.get()).toMatchObject({
      status: "running",
      processed: 1,
      pending: 1,
      pages: [],
    });
    await db`update tasks set lease_until=now()-interval '1 second' where id=${scan}`;
    await runner.leaseDeliveries();
    await db`update tasks set next_attempt_at=now() where id=${scan}`;
    expect(await runner.claim(scan, "website")).toBe(2);
    expect(await runner.saveCrawl(scan, 1, state, 0, false)).toBe(false);
    const resumed = await runner.siteInput(scan, 2);
    if (resumed?.kind !== "site_crawl")
      throw new Error("Missing crawl progress");
    expect(resumed.state.pages).toHaveLength(1);
    expect(resumed.state.pending).toEqual(state.pending);
    resumed.state.pending = [];
    resumed.state.pages.push({
      ...state.pages[0]!,
      url: url + "pricing",
      purpose: "pricing",
      links: [],
      facts: [],
    });
    expect(await runner.saveCrawl(scan, 2, resumed.state, 1, true)).toBe(true);
    expect(await readonlyCrawls.get()).toMatchObject({
      status: "completed",
      processed: 2,
      pages: [
        { change: "new", version: 1 },
        { change: "new", version: 1 },
      ],
    });
    expect(await crawls.writingEvidence()).toMatchObject([
      { value: "reports", source: url, version: 1 },
    ]);
    await manager.save(profile);
    expect(await crawls.writingEvidence()).toEqual([]);
    await manager.save({ ...profile, reviewed: true });
    await Promise.all([crawls.start(), crawls.start()]);
    expect(await crawls.writingEvidence()).toEqual([]);
    const repeat = await claim();
    const second = await runner.siteInput(repeat, 1);
    if (second?.kind !== "site_crawl") throw new Error("Missing second crawl");
    expect(second.previous).toHaveLength(2);
    const next = second.previous[1]!;
    next.text = "New pricing";
    next.fingerprint = "b".repeat(64);
    expect(
      await runner.saveCrawl(
        repeat,
        1,
        { ...second.state, initialized: true, pages: second.previous },
        0,
        true,
      ),
    ).toBe(true);
    expect((await crawls.get()).pages).toMatchObject([
      { version: 1, change: "unchanged" },
      { version: 2, change: "changed" },
    ]);
    expect(
      await db`select url from site_content_versions where project_id=${p}`,
    ).toHaveLength(3);
    await crawls.start();
    const failed = await claim();
    const skipped = [{ url, reason: "robots_denied" }];
    expect(
      await runner.saveCrawl(
        failed,
        1,
        { ...second.state, initialized: true, skipped },
        0,
        true,
      ),
    ).toBe(true);
    expect(await crawls.get()).toMatchObject({
      status: "failed",
      error: "empty_crawl",
      pages: [],
      skipped,
    });
    expect(await crawls.writingEvidence()).toEqual([]);
    await manager.save({
      ...profile,
      exclusions: ["/pricing"],
      reviewed: true,
    });
    await crawls.start();
    const stale = await claim();
    const excluded = await runner.siteInput(stale, 1);
    if (excluded?.kind !== "site_crawl") throw new Error("Missing crawl");
    expect(excluded.previous).toEqual([]);
    await manager.save({ ...profile, reviewed: true });
    expect(await crawls.get()).toMatchObject({ status: "idle", pages: [] });
    await expect(crawls.start()).rejects.toMatchObject({
      code: "CRAWL_SETTINGS_CHANGED",
    });
    expect(await runner.saveCrawl(stale, 1, excluded.state, 0, false)).toBe(
      false,
    );
    expect(await crawls.writingEvidence()).toEqual([]);
    const verified = await manager.issue({ hostname, method: "dns" });
    expect(verified.domains[0]).toMatchObject({
      status: "verified",
      challenge: { id: proof.id, value: proof.value },
    });
    expect(await monitoringAllowed(worker, grant, hostname)).toBe(true);
    expect(await monitoringAllowed(worker, grant, "docs." + hostname)).toBe(
      false,
    );
    expect(
      await monitoringAllowed(
        worker,
        { ...grant, grantId: crypto.randomUUID() },
        hostname,
      ),
    ).toBe(false);
    expect(await reader.get()).toMatchObject({
      monitoringAllowed: true,
      read: null,
      profile: { company: profile.company },
      domains: [
        { status: "verified", challenge: null },
        { status: "unverified", challenge: null },
      ],
    });
    await check("missing");
    expect(await crawls.writingEvidence()).toEqual([]);
    expect(await monitoringAllowed(worker, grant, hostname)).toBe(false);
    expect((await manager.get())?.monitoringAllowed).toBe(false);
    await check("valid");
    await manager.request(proof.id);
    const retry = await claim();
    await runner.failAttempt(retry, 1);
    for (const attempt of [2, 3]) {
      await db`update tasks set next_attempt_at=now() where id=${retry}`;
      expect(await runner.claim(retry, "website")).toBe(attempt);
      await runner.failAttempt(retry, attempt);
    }
    expect(
      await db`select status from tasks where id=${retry} and status='review'`,
    ).toHaveLength(1);
    for (const service of [manager, reader])
      expect((await service.get())?.monitoringAllowed).toBe(false);
    await check("valid");
    expect((await reader.get())?.monitoringAllowed).toBe(true);
    await manager.request(proof.id);
    const expired = await claim();
    await db`update verification_challenges set expires_at=now()-interval '1 day' where id=${proof.id}`;
    expect(await runner.completeSite(expired, 1, { proof: "valid" })).toBe(
      false,
    );
    await expect(manager.request(proof.id)).rejects.toMatchObject({
      status: 404,
    });
    expect((await reader.get())?.monitoringAllowed).toBe(false);
    expect(await monitoringAllowed(worker, grant, hostname)).toBe(false);
    const renewed = await manager.issue({ hostname, method: "dns" });
    const replacement = renewed.domains[0]!.challenge!;
    expect(replacement.id).not.toBe(proof.id);
    expect(replacement.value).not.toBe(proof.value);
    const switched = await manager.issue({ hostname, method: "file" });
    const file = switched.domains[0]!.challenge!;
    expect(file.method).toBe("file");
    expect(file.id).not.toBe(replacement.id);
    expect(file.value).not.toBe(replacement.value);
    const retried = await manager.issue({ hostname, method: "file" });
    expect(retried.domains[0]!.challenge).toEqual(file);
    await expect(manager.request(replacement.id)).rejects.toMatchObject({
      status: 404,
    });
    for (let i = 1; i < 5; i++) {
      await manager.request(null);
      await preview();
    }
    await expect(manager.request(null)).rejects.toMatchObject({ status: 429 });
    expect((await manager.get())?.profile.company).toBe(profile.company);
  } finally {
    await db`delete from "user" where id in (${owner.id},${admin.id},${editor.id})`;
    await Promise.all([db.close(), api.close(), worker.close()]);
  }
}, 30000);
