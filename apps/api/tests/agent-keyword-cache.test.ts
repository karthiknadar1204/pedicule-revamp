import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { type KeywordInput, type KeywordQuote } from "@repo/contracts";
import {
  authSchema,
  keywordService,
  modelExecution,
  openDatabase,
  siteService,
  workspaceService,
} from "@repo/db";
import * as provider from "worker/keywords";
import { fingerprint } from "../../../packages/db/src/keyword-rules";
import { sealSecret } from "../../../packages/db/src/vault";
import { expand } from "../src/agent-keywords";
import { projectCredential } from "./byok-fixture";
import { localDatabase } from "./workflow-recovery/local";

test("keyword agent previews reuse signed evidence and reject changed requests and rotated keys", async () => {
  const { config, sql } = localDatabase();
  const database = openDatabase(config);
  const actor = {
    id: randomUUID(),
    email: randomUUID() + "@example.org",
    name: "Keyword owner",
    emailVerified: true,
    createdAt: new Date(),
  };
  const vaultKey = randomBytes(32).toString("base64");
  try {
    await database.db.insert(authSchema.user).values(actor);
    const agency = workspaceService(database, actor);
    const workspaceId = (await agency.createWorkspace("Catalog")).id;
    const projectId = (await agency.createProject(workspaceId, "Studio")).id;
    const scope = { workspaceId, projectId };
    const context = {
      database,
      actor,
      ...scope,
      vaultKey,
      workflows: undefined,
    };
    const site = siteService(database, actor, workspaceId, projectId);
    const domain = "studio.invalid";
    await site.add({ url: "https://" + domain + "/" });
    const { domains } = await site.issue({ hostname: domain, method: "dns" });
    await sql`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where id=${domains[0]!.challenge!.id}`;
    await site.save({
      company: "Studio",
      market: "India",
      timeZone: "Asia/Kolkata",
      language: "en",
      description: "Brand design",
      exclusions: [],
      products: ["Logos"],
      subdomains: [],
      reviewed: true,
    });
    const connectionId = await projectCredential(
      database,
      actor,
      workspaceId,
      projectId,
      vaultKey,
      undefined,
      "dataforseo",
    );
    const service = keywordService(database, actor, scope, vaultKey, provider);
    const seeds = [
      "design",
      "icons",
      "backgrounds",
      "fashion",
      "art",
      "portraits",
    ];
    const quotes: KeywordQuote[] = [];
    for (const [i, keyword] of seeds.slice(0, 5).entries()) {
      const id = randomUUID();
      const input: KeywordInput = {
        country: "IN",
        language: "en",
        keywords: [keyword],
        operation: "suggestions",
        limit: 100,
        depth: 10,
        domain,
        tag: id,
        sweep: false,
      };
      const response = {
        id: randomUUID(),
        code: 20000,
        costMicros: 13200,
        status: "complete",
        metrics: [
          {
            keyword: "learn to design",
            volume: 100 * (i + 1),
            difficulty: null,
            cpc: null,
            detectedLanguage: "en",
            otherLanguage: false,
          },
        ],
      };
      await sql`insert into keyword_tasks(workspace_id,project_id,id,requester_id,connection_id,version,fingerprint,input,source,status,response,settled_at)
        values (${workspaceId},${projectId},${id},${actor.id},${connectionId},1,${fingerprint(input)},${JSON.stringify(input)}::text::jsonb,'manual','complete',${JSON.stringify(response)}::text::jsonb,now())`;
      const { tag, domain: host, sweep, ...request } = input;
      const quote = await service.quote({ ...request, fresh: false });
      expect(quote).toMatchObject({
        cached: true,
        costMicros: 0,
        receiptIds: [id],
        count: 0,
      });
      quotes.push(quote);
    }
    await projectCredential(
      database,
      actor,
      workspaceId,
      projectId,
      vaultKey,
      undefined,
      "openai",
    );
    const judge = modelExecution(database, actor, scope, vaultKey);
    const before = await judge.history();
    expect(before.preview?.measurements).toMatchObject([
      { keyword: "learn to design", volume: 500, kd: null },
    ]);
    await sql`update keyword_tasks set response=jsonb_set(response,'{metrics,0,difficulty}','0') where project_id=${projectId}`;
    const revised = await judge.history();
    expect(revised.preview?.measurements).toMatchObject([
      { keyword: "learn to design", volume: 500, kd: 0 },
    ]);
    expect(revised.preview?.proof).not.toBe(before.preview?.proof);
    const confirm = { quotes, costMicros: 0 };
    const preview = await expand(context, { seeds });
    expect(preview).toMatchObject({
      expanded: seeds.slice(0, 5),
      skipped: ["portraits"],
      cached: 5,
      costMicros: 0,
      ideas: [{ keyword: "learn to design", volume: 500, kd: 0 }],
      status: "complete",
    });
    expect(await expand(context, { seeds, confirm })).toEqual(preview);
    const stale = { code: "QUOTE_CHANGED" };
    const modified = structuredClone(confirm);
    modified.quotes[2]!.receiptIds = [randomUUID()];
    await expect(
      expand(context, { seeds, confirm: modified }),
    ).rejects.toMatchObject(stale);
    await expect(
      expand(context, { seeds, confirm: { ...confirm, costMicros: 1 } }),
    ).rejects.toMatchObject(stale);
    await expect(
      expand(context, { seeds: [...seeds].reverse(), confirm }),
    ).rejects.toMatchObject(stale);
    const version = 2;
    const identity = Buffer.from(
      JSON.stringify([
        workspaceId,
        projectId,
        connectionId,
        actor.id,
        "dataforseo",
        version,
      ]),
    );
    const replacement = sealSecret(
      identity,
      randomUUID() + ":" + randomUUID(),
      vaultKey,
    );
    await sql`update provider_connections set version=${version},sealed=${replacement} where id=${connectionId}`;
    await expect(expand(context, { seeds, confirm })).rejects.toMatchObject(
      stale,
    );
    expect(await expand(context, { seeds })).toEqual(preview);
    const [total] =
      await sql`select count(*)::int as n from keyword_tasks where project_id=${projectId}`;
    expect(total.n).toBe(5);
  } finally {
    await sql`delete from "user" where id=${actor.id}`;
    await Promise.all([sql.close(), database.close()]);
  }
}, 30000);
