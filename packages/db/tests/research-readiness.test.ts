import { contentIdeas } from "../src/content-schema";
import { recordResearchIdeas } from "../src/content-store";
import { mergedDifficulty } from "../src/research-provider";
import { expect, test } from "bun:test";
import { randomUUID, randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  websiteProfile,
  type KeywordInput,
  type ResearchCandidate,
} from "@repo/contracts";
import {
  authSchema,
  inventoryService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { day, fingerprint } from "../src/keyword-rules";
import { keywordMarkets, keywordTasks } from "../src/keyword-schema";
import { countIndexedPublications, researchInput } from "../src/research-input";
import { nextResearchCheck, researchService } from "../src/research-service";
import { researchRuns } from "../src/research-schema";
import { required, tenant } from "../src/tenant";
import { projectCredential } from "./project-credential";

test("30A · Morning research observes early, normal and empty-run intervals", () => {
  const anchor = new Date("2026-01-01T05:30:00Z");
  const after = (days: number) => new Date(+anchor + days * day);
  expect(nextResearchCheck(after(1), anchor, 4 * day)).toEqual({
    due: false,
    next: after(4),
  });
  expect(nextResearchCheck(after(4), anchor, 4 * day)).toEqual({
    due: true,
    next: after(5),
  });
  expect(nextResearchCheck(after(6.5), anchor, 6.5 * day)).toEqual({
    due: false,
    next: after(7),
  });
  expect(nextResearchCheck(after(6.5), undefined, 6.5 * day).due).toBe(true);
  expect(nextResearchCheck(after(7), anchor, 28 * day)).toEqual({
    due: false,
    next: after(28),
  });
});

test("30A · Only verified newly published articles indexed after publication count toward expansion", () => {
  const publishedAt = new Date("2026-01-01T00:00:00Z");
  const proof = { newPage: true, rollback: false, afterHash: "verified" };
  const publication = {
    proof,
    publishedAt,
    url: "https://www.example.org/article/",
  };
  const indexed = new Map(
    ["article", "preexisting", "withdrawn", "revision", "old-index"].map(
      (path) => [
        "example.org/" + path,
        +publishedAt + (path === "old-index" ? -1 : 1),
      ],
    ),
  );
  expect(
    countIndexedPublications(indexed, [
      {
        ...publication,
        url: "https://example.org/withdrawn",
        proof: { ...proof, rollback: true },
      },
      { ...publication, url: "https://example.org/withdrawn" },
      publication,
      { ...publication, url: "https://example.org/article" },
      {
        ...publication,
        url: "https://example.org/revision",
        proof: { ...proof, newPage: false },
      },
      { ...publication, url: "https://example.org/old-index" },
    ]),
  ).toBe(1);
});

test("30A · Readiness isolates project history, remembers policy without recurrence and orders seeds by measured volume", async () => {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [DATABASE_URL_UNPOOLED, config.DATABASE_URL])
    if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
      throw new Error("Research tests require local PostgreSQL");
  const api = openDatabase(config),
    admin = openDatabase({
      DATABASE_URL: DATABASE_URL_UNPOOLED,
      DATABASE_POOL_MAX: 1,
    });
  const owner = {
    id: randomUUID(),
    name: "Owner",
    email: randomUUID() + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
  const vault = randomBytes(32).toString("base64");
  try {
    await api.db.insert(authSchema.user).values(owner);
    const app = workspaceService(api, owner);
    const workspaceId = (await app.createWorkspace("Studio")).id;
    const projectId = (await app.createProject(workspaceId, "Site")).id;
    const scope = { workspaceId, projectId };
    const site = siteService(api, owner, workspaceId, projectId);
    const hostname = "studio.example.org";
    await site.add({ url: "https://" + hostname + "/" });
    await site.issue({ method: "dns", hostname });
    await admin.db.execute(
      sql`update verification_challenges set checked_at=now(),verified_at=now() where project_id=${projectId}`,
    );
    const state = required(await site.get());
    await site.save({ ...state.profile, exclusions: ["/internal"] });
    await inventoryService(api, owner, scope).edit(
      null,
      websiteProfile.parse({
        name: "Studio",
        short: "Language classes for professionals.",
        tagline: "",
        long: "",
        language: "en",
        categories: ["Education"],
        tags: [],
        problems: [],
        offerings: [],
        differentiators: [],
        writingStyle: "",
        audience: "",
        claims: [],
      }),
    );
    const credential = await projectCredential(
      api,
      owner,
      workspaceId,
      projectId,
      "dataforseo",
      vault,
    );
    const service = researchService(api, owner, scope, vault);
    const plan = {
      enabled: false,
      articlesPerWeek: 3,
      blockedTopics: ["Coupon codes"],
      policy: "v2",
    } as const;
    await service.schedule({ ...plan, blockedTopics: [...plan.blockedTopics] });
    const read = () =>
      tenant(api, owner).scoped(workspaceId, projectId, "read", (tx) =>
        researchInput(tx, scope, owner.id, vault, new Date()),
      );
    const { market, input: current } = await read();
    const input = required(current);
    expect(input.profile.blockedTopics).toEqual(["Coupon codes"]);
    const keywords = [
      "subject unknown",
      "low volume",
      "high volume",
      "no searches",
    ];
    const id = randomUUID();
    const request: KeywordInput = {
      ...market,
      tag: id,
      operation: "overview",
      depth: 10,
      limit: 100,
      sweep: false,
      domain: hostname,
      keywords,
    };
    await admin.db
      .update(keywordMarkets)
      .set({
        tracked: keywords.map((keyword) => ({
          id: randomUUID(),
          keyword,
          createdAt: new Date().toISOString(),
        })),
      })
      .where(eq(keywordMarkets.projectId, projectId));
    await admin.db.insert(keywordTasks).values({
      ...scope,
      id,
      input: request,
      version: credential.version,
      connectionId: credential.id,
      requesterId: owner.id,
      source: "manual",
      fingerprint: fingerprint(request),
      status: "complete",
      settledAt: new Date(),
      response: {
        id: randomUUID(),
        code: 20000,
        status: "complete",
        costMicros: 0,
        metrics: keywords.map((keyword, index) => ({
          keyword,
          volume: [null, 25, 70, 0][index]!,
          difficulty: null,
          competition: null,
          cpc: null,
          otherLanguage: null,
          detectedLanguage: null,
          intent: null,
        })),
      },
    });
    const difficulty = { ...request, operation: "difficulty" as const };
    const scored = {
      keyword: keywords[0]!,
      volume: null,
      difficulty: 12,
      otherLanguage: null,
      competition: null,
      cpc: null,
      detectedLanguage: null,
      intent: null,
    };
    const base = {
      id: randomUUID(),
      code: 20000,
      costMicros: 0,
      status: "complete" as const,
    };
    const newest = {
      input: { ...difficulty, keywords: [scored.keyword] },
      response: { ...base, metrics: [] },
    };
    const other = { ...scored, keyword: keywords[1]!, difficulty: 0 };
    const old = {
      input: difficulty,
      response: { ...base, metrics: [scored, other] },
    };
    expect(mergedDifficulty([newest, old], keywords)).toEqual([other]);
    const dr = {
      ...request,
      operation: "domain" as const,
      keywords: [],
      tag: randomUUID(),
    };
    await admin.db.insert(keywordTasks).values({
      ...scope,
      id: dr.tag,
      input: dr,
      version: credential.version,
      connectionId: credential.id,
      requesterId: owner.id,
      source: "research",
      fingerprint: fingerprint(dr),
      status: "complete",
      settledAt: new Date(Date.now() - 31 * day),
      response: {
        ...base,
        strength: {
          rating: 41,
          backlinks: 10,
          referringDomains: 3,
          referringMainDomains: 3,
          spamScore: null,
        },
      },
    });
    expect((await read()).input?.lastRating).toBe(41);
    const idea: ResearchCandidate = {
      keyword: "language classes",
      source: "discovery",
      status: "approved",
      reason: "Relevant",
      volume: 120,
      difficulty: 0,
      position: null,
      impressions: null,
      days: null,
      fit: 0.9,
      evergreen: 0.7,
      competitor: 0.2,
      intent: "commercial",
      cluster: "education",
      shortlist: 1,
      rank: 1,
      worth: null,
      priority: 1,
      competition: null,
      signals: [],
    };
    const now = Date.now();
    for (const [index, kind] of [
      "completed",
      "skipped",
      "comparison",
      "folder",
    ].entries()) {
      const runId = randomUUID();
      const skipped = kind === "skipped";
      await admin.db.insert(researchRuns).values({
        ...scope,
        id: runId,
        requesterId: owner.id,
        request: {
          id: runId,
          policy: "default",
          ignoreDead: false,
          scheduled: false,
          shadow: kind === "comparison",
        },
        input:
          kind === "folder"
            ? {
                ...input,
                profile: {
                  ...input.profile,
                  url: input.profile.url + "docs/",
                },
              }
            : input,
        createdAt: new Date(now - (4 - index) * day),
        finishedAt: new Date(),
        status: skipped ? "skipped" : "completed",
        result: {
          engine: null,
          searchDays: 0,
          searchRoom: 0,
          passed: 1,
          measured: 1,
          deadSeeds: [],
          shortlist: [],
          candidates: skipped
            ? []
            : [
                idea,
                {
                  ...idea,
                  keyword: "English words",
                  status: "rejected",
                  source: "search",
                },
                { ...idea, keyword: "language deals", status: "rejected" },
              ],
        },
      });
    }
    const interrupted = randomUUID();
    await admin.db.insert(researchRuns).values({
      ...scope,
      id: interrupted,
      requesterId: owner.id,
      request: {
        id: interrupted,
        policy: "default",
        ignoreDead: false,
        scheduled: false,
        shadow: false,
      },
      input,
      createdAt: new Date(now),
      finishedAt: new Date(),
      status: "failed",
      result: {
        engine: null,
        searchDays: 27,
        searchRoom: 3,
        passed: 0,
        measured: 0,
        deadSeeds: [],
        shortlist: [],
        candidates: [
          {
            ...idea,
            source: "search",
            keyword: "search console opportunity",
          },
        ],
      },
    });
    const project = tenant(api, owner);
    await project.scoped(workspaceId, projectId, "write", async (tx) => {
      const runs = await tx
        .select()
        .from(researchRuns)
        .where(eq(researchRuns.projectId, projectId));
      for (const run of runs)
        await recordResearchIdeas(tx, run, run.result!.candidates);
    });
    const inventory = () =>
      admin.db
        .select({
          site: contentIdeas.site,
          keyword: contentIdeas.keyword,
          status: contentIdeas.status,
        })
        .from(contentIdeas)
        .where(eq(contentIdeas.projectId, projectId))
        .orderBy(contentIdeas.keyword);
    const rows = await inventory();
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.site === input.profile.url)).toBeTrue();
    const loaded = await read();
    expect(loaded.input?.stats.fromSearch).toBe(1);
    expect(loaded.input?.backoff.recent_added).toEqual([]);
    expect(loaded.latest?.getTime()).toBe(now - 3 * day);
    expect(loaded.input?.history.tracked).toEqual([
      "high volume",
      "low volume",
      "no searches",
      "subject unknown",
    ]);
    expect(loaded.input?.history.rejected).toEqual([
      { keyword: "language deals", reason: "Relevant" },
    ]);
    expect(loaded.readiness).toMatchObject({
      measured: 4,
      inventory: 2,
      approved: 2,
      rejected: 1,
      backlog: 24,
    });
    await expect(
      service.schedule({ ...plan, enabled: true, blockedTopics: [] }),
    ).rejects.toMatchObject({ code: "RESEARCH_NOT_READY" });
    await admin.db.execute(sql`
      update keyword_markets set research_at=now()-interval '1 hour',
      research=research || '{"enabled":true,"authorization":"revoked"}'::jsonb
      where project_id=${projectId} and research is not null
    `);
    expect((await service.dashboard()).schedule.enabled).toBe(true);
    await service.due();
    await service.due();
    const dashboard = await service.dashboard();
    expect(dashboard.schedule).toMatchObject({ ...plan, nextAt: null });
    expect(dashboard.runs).toHaveLength(5);

    const late = required(
      (
        await admin.db
          .select()
          .from(researchRuns)
          .where(eq(researchRuns.id, interrupted))
      )[0],
    );
    const publish = (candidates: ResearchCandidate[]) =>
      project.scoped(workspaceId, projectId, "write", (tx) =>
        recordResearchIdeas(tx, late, candidates),
      );
    await service.schedule({
      ...plan,
      blockedTopics: ["Language classes", "Student discounts"],
    });
    await publish([
      { ...idea, keyword: "online student discounts" },
      { ...idea, keyword: "student travel discounts", status: "pending" },
      { ...idea, keyword: "business writing", status: "pending" },
    ]);
    const afterPolicy = await inventory();
    expect(afterPolicy.map(({ keyword, status }) => [keyword, status])).toEqual(
      [
        ["business writing", "approved"],
        ["language classes", "rejected"],
        ["language deals", "rejected"],
        ["search console opportunity", "approved"],
      ],
    );
    const nextMarket = market.country === "US" ? "GB" : "US";
    await admin.db.execute(
      sql`update site_profiles set market=${nextMarket} where project_id=${projectId}`,
    );
    expect((await read()).market.country).toBe(nextMarket);
    await publish([{ ...idea, keyword: "international classes" }]);
    expect(await inventory()).toEqual(afterPolicy);
    await admin.db.execute(
      sql`update site_profiles set market=${market.country} where project_id=${projectId}`,
    );
    expect((await read()).market.country).toBe(market.country);
    await admin.db.execute(
      sql`delete from verification_challenges where project_id=${projectId}`,
    );
    await publish([{ ...idea, keyword: "evening seminars" }]);
    expect(await inventory()).toEqual(afterPolicy);
  } finally {
    await admin.db
      .delete(authSchema.user)
      .where(eq(authSchema.user.id, owner.id));
    await Promise.all([api.close(), admin.close()]);
  }
});
