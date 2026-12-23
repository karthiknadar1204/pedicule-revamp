import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import {
  authSchema,
  keywordResearchService,
  keywordRunner,
  openDatabase,
  siteService,
  spendingService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";

test("keyword reservations, checkpoints, cache, history and account limits survive restarts", async () => {
  const config = readDatabaseConfig(process.env);
  const background = readWorkerDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [
    config.DATABASE_URL,
    DATABASE_URL_UNPOOLED,
    background.DATABASE_URL,
  ]) {
    if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
      throw new Error("Research tests require local PostgreSQL");
  }
  const api = openDatabase(config);
  const db = connect(DATABASE_URL_UNPOOLED, 1);
  let worker = openDatabase(background);
  const id = randomUUID();
  const user = {
    id,
    name: "Owner",
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
  const key = randomBytes(32).toString("base64");
  try {
    await api.db.insert(authSchema.user).values(user);
    const workspace = workspaceService(api, user);
    const { id: w } = await workspace.createWorkspace("Research");
    const { id: p } = await workspace.createProject(w, "Editor");
    const site = siteService(api, user, w, p);
    await site.add({ url: "https://studio.invalid/" });
    await site.save({
      company: "Studio",
      market: "India",
      language: "en",
      timeZone: "UTC",
      reviewed: true,
      products: ["Studio AI photo editor"],
      description: "AI photo editing for product photos",
      exclusions: [],
      subdomains: [],
    });
    const scan = randomUUID();
    await db`insert into tasks(id,workspace_id,project_id,requester_id,request_key,kind,period,status,result,finished_at)
      values (${scan},${w},${p},${id},${randomUUID()},'site_crawl','all','completed','{}',now())`;
    await db`insert into site_crawls(workspace_id,project_id,task_id,checkpoint)
      values (${w},${p},${scan},'{"url":"https://studio.invalid/","exclusions":[]}')`;
    await db`insert into site_content_versions(workspace_id,project_id,url,version,data)
      values (${w},${p},'https://studio.invalid/',1,'{"purpose":"home","title":"AI Photo Editor | Studio"}')`;
    await db`insert into site_crawl_pages(workspace_id,project_id,task_id,url,version)
      values (${w},${p},${scan},'https://studio.invalid/',1)`;
    const spending = spendingService(api, user, w, p, key);
    const service = keywordResearchService(
      api,
      user,
      { workspaceId: w, projectId: p },
      key,
    );
    expect((await service.report()).country).toBe("IN");
    const report = () => service.report("US");
    const submit = (quote: string) =>
      service.report("US", { country: "US", quote });
    expect((await report()).blocked).toBe("connection");
    const connection = await spending.credentials.add({
      supplier: "dataforseo",
      key: "user:" + randomUUID(),
    });
    await db`update provider_connections set status='verified' where id=${connection.id}`;
    await db`update funding_entitlements set enabled=true,limit_micros=1000000,limit_units=100 where funding='customer' and workspace_id=${w}`;
    const quote = await report();
    expect(quote.blocked).toBe("budget");
    await expect(submit(quote.quote)).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
    });
    const budget = {
      funding: "customer" as const,
      limitMicros: quote.estimateMicros,
      limitUnits: quote.tasks,
    };
    await spending.budget(budget);
    await expect(submit("stale")).rejects.toMatchObject({
      code: "QUOTE_CHANGED",
    });
    const [first, duplicate] = await Promise.all([
      submit(quote.quote),
      submit(quote.quote),
    ]);
    const run = first.run!.id;
    expect(duplicate.run?.id).toBe(run);
    const balance = async () =>
      (await spending.budgets()).find((b) => b.funding === "customer")!;
    expect(await balance()).toMatchObject({
      availableMicros: 0,
      heldMicros: quote.estimateMicros,
      heldUnits: quote.tasks,
    });
    expect((await service.report("IN")).blocked).toBe("budget");
    let runner = keywordRunner(worker, key);
    expect(await runner.due()).toContain(run);
    const job = (await runner.claim(run))!;
    expect(job.credential.startsWith("user:")).toBe(true);
    expect(await runner.claim(run)).toBeNull();
    const seed = quote.seeds[0]!.keyword;
    for (const step of job.steps.filter((s) => s.operation !== "rank"))
      step.receipts = [
        {
          id: randomUUID(),
          costMicros: 100,
          code: 20000,
          status: "complete",
          metrics:
            step.operation === "overview"
              ? [{ keyword: seed, volume: 0, difficulty: null, intent: null }]
              : step.operation === "related"
                ? [{ keyword: seed, volume: 250, difficulty: 36, intent: null }]
                : [],
        },
      ];
    const taskId = randomUUID();
    const ranking = job.steps.find((s) => s.operation === "rank")!;
    expect(ranking.keywords).toEqual([seed, "ai photo editing"]);
    ranking.receipts = [
      { id: taskId, costMicros: 600, code: 20100, status: "pending" },
      {
        id: randomUUID(),
        costMicros: 600,
        code: 20000,
        status: "complete",
        results: [],
      },
    ];
    expect(await runner.save(job)).toBe(true);
    expect(await runner.save(job)).toBe(false);
    await worker.close();
    worker = openDatabase(background);
    runner = keywordRunner(worker, key);
    expect(await runner.claim(run)).toBeNull();
    await db`update keyword_runs set next_at=now() where id=${run}`;
    const resumed = (await runner.claim(run))!;
    const receipt = resumed.steps.at(-1)!.receipts[0]!;
    expect(receipt.id).toBe(taskId);
    receipt.status = "complete";
    receipt.code = 20000;
    receipt.results = [
      {
        domain: "studio.invalid",
        position: 4,
        title: "Studio",
        url: "https://studio.invalid/",
      },
    ];
    expect(await runner.save(resumed)).toBe(true);
    expect((await service.report()).country).toBe("US");
    const cached = await report();
    expect(cached).toMatchObject({
      estimateMicros: 0,
      tasks: 0,
      run: {
        id: run,
        status: "complete",
        spentMicros: 1600,
        reservedMicros: 0,
      },
    });
    expect(cached.keywords.find((k) => k.keyword === seed)).toMatchObject({
      volume: 0,
      difficulty: null,
      intent: null,
      position: 4,
      history: [{ position: 4, date: expect.any(String) }],
    });
    expect((await submit(cached.quote)).run?.id).toBe(run);
    expect(await balance()).toMatchObject({ spentMicros: 1600, heldMicros: 0 });
    expect((await service.report("IN")).keywords).toHaveLength(0);
    await db`update keyword_runs set created_at=now()-interval '2 days' where id=${run}`;
    expect(await report()).toMatchObject({
      tasks: 2,
      rankDepth: 30,
      confirmation: true,
      cached: 5,
      estimateMicros: 9000,
    });
    await spending.budget({ ...budget, limitUnits: 100, limitMicros: 1000000 });
    const recheck = (await submit((await report()).quote)).run!.id;
    const shallow = (await runner.claim(recheck))!;
    expect(shallow.steps).toHaveLength(1);
    expect(shallow.steps[0]).toMatchObject({
      depth: 30,
      keywords: [seed],
      verifyDrop: [seed],
    });
    shallow.steps[0]!.receipts = [
      {
        id: randomUUID(),
        code: 20000,
        costMicros: 2400,
        status: "complete",
        results: [],
      },
    ];
    expect(await runner.save(shallow)).toBeTrue();
    expect((await report()).run).toMatchObject({
      reservedMicros: 6600,
      spentMicros: 2400,
      status: "running",
    });
    const deep = (await runner.claim(recheck))!;
    expect(deep.steps[1]).toMatchObject({ depth: 100, keywords: [seed] });
    deep.steps[1]!.receipts = [
      {
        id: randomUUID(),
        code: 20000,
        costMicros: 6600,
        status: "complete",
        results: [
          {
            domain: "studio.invalid",
            title: "Studio",
            url: "https://studio.invalid/",
            position: 32,
          },
        ],
        peopleAlsoAsk: ["Which editor helps sellers?"],
      },
    ];
    expect(await runner.save(deep)).toBeTrue();
    const found = (await report()).keywords.find((k) => k.keyword === seed);
    expect(found?.position).toBe(32);
    expect(found?.peopleAlsoAsk).toEqual(["Which editor helps sellers?"]);
    expect(found?.history.map((h) => h.position)).toEqual([32, 4]);
    expect((await report()).run).toMatchObject({
      reservedMicros: 0,
      spentMicros: 9000,
      status: "complete",
    });
    await db`update keyword_runs set created_at=created_at-interval '31 days' where project_id=${p}`;
    expect((await report()).tasks).toBe(quote.tasks);
    expect(
      (await report()).keywords.find((k) => k.keyword === seed),
    ).toMatchObject({
      volume: null,
      position: null,
      checkedAt: null,
      results: [],
    });
    const restarted = (await submit((await report()).quote)).run!.id;
    expect(await runner.claim(restarted)).toBeTruthy();
    await db`update keyword_runs set next_at=now() where id=${restarted}`;
    expect(await runner.claim(restarted)).toBeNull();
    expect((await report()).blocked).toBe("uncertain");
    expect((await balance()).heldUnits).toBe(1);
    await expect(submit((await report()).quote)).rejects.toMatchObject({
      code: "RESEARCH_UNCERTAIN",
    });
  } finally {
    await db`delete from "user" where id=${id}`;
    await Promise.all([api.close(), db.close(), worker.close()]);
  }
}, 30000);
