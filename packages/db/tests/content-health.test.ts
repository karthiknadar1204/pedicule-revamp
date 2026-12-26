import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { eq, sql } from "drizzle-orm";
import {
  authSchema,
  googleService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { contentHealth, searchDecline, zeroCheck } from "../src/content-health";
import {
  contentObservations,
  type ContentDay,
  type ContentObservations,
} from "../src/content-observations";
import { propertyLinks, searchDaily, syncCursors } from "../src/google-schema";
import { inventories } from "../src/inventory-schema";
import { day } from "../src/search-history";
import { tenant } from "../src/tenant";
import { inventory, url } from "./inventory-fixture";

const now = new Date("2026-02-02T05:30:00Z");
const ago = (days: number) => new Date(+now - days * day);
const date = (days: number) => ago(days).toISOString().slice(0, 10);
function window(totals: number[], counts: number[]): ContentDay[] {
  const rows: ContentDay[] = [];
  for (const [i, n] of counts.entries()) {
    const total = totals[i]!;
    for (let j = 0; j < n; j++)
      rows.push({
        date: date(3 + rows.length),
        impressions: Math.floor(total / n) + Number(j < total % n),
        pages: [],
      });
  }
  return rows;
}

test("31 · Seven settled days below 40% require observed history and a current, complete week", () => {
  const decline = window([99, 1000], [7, 28]);
  const control = window([100, 1000], [7, 28]);
  expect(searchDecline(decline, now)).toEqual({
    days: 7,
    actual: 99,
    expected: 250,
  });
  expect(searchDecline(control, now)).toBeNull();
  expect(searchDecline(decline.slice(0, 20), now)).toBeNull();
  expect(searchDecline(decline.slice(0, 21), now)?.days).toBe(7);
  expect(
    searchDecline(
      decline.filter((_, i) => i !== 2),
      now,
    ),
  ).toBeNull();
  expect(searchDecline(decline, new Date(+now + 8 * day))).toBeNull();
  expect(
    searchDecline(
      [...decline, { date: date(1), impressions: 9999, pages: null }],
      now,
    )?.days,
  ).toBe(7);
});

test("31 · Small properties have an inclusive decline threshold and tolerate one missing recent day", () => {
  const drop = window([20, 50], [14, 14]);
  expect(searchDecline(drop, now)?.days).toBe(14);
  expect(searchDecline(window([21, 50], [14, 14]), now)).toBeNull();
  expect(searchDecline(window([19, 49], [14, 14]), now)).toBeNull();
  expect(
    searchDecline(
      drop.filter((_, i) => i !== 3),
      now,
    )?.days,
  ).toBe(14);
  expect(
    searchDecline(
      drop.filter((_, i) => i !== 3 && i !== 8),
      now,
    ),
  ).toBeNull();
  const scope = {
    createdAt: ago(100),
    articles: [],
    link: null,
    history: drop,
  };
  expect(contentHealth(scope, now, ago(27), null)).toBeNull();
  expect(contentHealth(scope, now, ago(28), null)?.rule).toBe("collapse");
});

test("31 · Zero impressions need three current confirmations tied to the same property and indexed dates", () => {
  const scope: ContentObservations = {
    createdAt: ago(100),
    articles: [21, 22, 23].map((age, i) => ({
      page: url + "article/" + i,
      title: null,
      keyword: null,
      publishedAt: ago(age + 1).toISOString(),
      indexedAt: ago(age).toISOString(),
      managed: true,
    })),
    history: window([140], [14]),
    link: {
      id: randomUUID(),
      grantId: randomUUID(),
      status: "ready",
      error: null,
      limited: false,
      property: {
        service: "search",
        siteUrl: url,
        name: "Studio",
        id: url,
        timeZone: "UTC",
        streamId: null,
      },
      from: date(16),
      to: date(3),
      lastSyncedAt: now.toISOString(),
    },
  };
  const check = zeroCheck(scope, now, null)!;
  expect(check.articles).toHaveLength(3);
  expect(contentHealth(scope, now, null, null)).toBeNull();
  expect(contentHealth(scope, now, null, check)?.rule).toBe("zero-impressions");
  expect(
    contentHealth(scope, now, null, {
      ...check,
      articles: check.articles.slice(0, 2),
    }),
  ).toBeNull();
  expect(
    contentHealth(scope, now, null, {
      ...check,
      link: { ...check.link, id: randomUUID() },
    }),
  ).toBeNull();
  expect(contentHealth(scope, now, ago(24), check)).toBeNull();
  expect(contentHealth(scope, now, ago(25), check)?.rule).toBe(
    "zero-impressions",
  );
  scope.history[0]!.pages = [
    "http://www.studio.example.org/article/0/?ref=google",
  ];
  expect(contentHealth(scope, now, null, check)).toBeNull();
  scope.history[0]!.pages = null;
  expect(zeroCheck(scope, now, null)).toBeNull();
  scope.articles = Array.from({ length: 6 }, (_, i) => ({
    ...scope.articles[0]!,
    page: url + i,
    publishedAt: ago(60).toISOString(),
    indexedAt: null,
  }));
  expect(contentHealth(scope, now, ago(1), null)?.rule).toBe("low-index");
});

test("31 · Verified deliveries and complete per-property reports define the publishing sample", async () => {
  const runtime = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const uri of [runtime.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(uri).hostname))
      throw new Error("Content health tests require local PostgreSQL");
  const admin = openDatabase({
    DATABASE_URL: DATABASE_URL_UNPOOLED,
    DATABASE_POOL_MAX: 1,
  });
  const api = openDatabase(runtime);
  const owner = {
    id: randomUUID(),
    email: randomUUID() + "@example.org",
    name: "Owner",
    emailVerified: true,
    createdAt: new Date(),
  };
  try {
    await api.db.insert(authSchema.user).values(owner);
    const workspace = workspaceService(api, owner);
    const { id: workspaceId } = await workspace.createWorkspace("Content");
    const { id: projectId } = await workspace.createProject(
      workspaceId,
      "Studio",
    );
    const scope = { workspaceId, projectId };
    const read = () =>
      tenant(api, owner).scoped(workspaceId, projectId, "read", (tx) =>
        contentObservations(tx, scope, now),
      );
    const site = siteService(api, owner, workspaceId, projectId);
    await site.add({ url });
    await site.issue({ hostname: new URL(url).hostname, method: "dns" });
    await admin.db.execute(
      sql`update verification_challenges set checked_at=now(),verified_at=now() where project_id=${projectId}`,
    );
    const state = (await site.get())!;
    const snapshot = inventory();
    const page = url + "tutorials/how-to-learn";
    snapshot.pages.push(
      ...[page, page + "-other", page + "-redirected"].map((item) => ({
        ...snapshot.pages[0]!,
        url: item,
        published: date(90),
        purpose: "article" as const,
        exact: item !== page + "-redirected",
      })),
    );
    await admin.db
      .insert(inventories)
      .values({
        ...scope,
        url,
        exclusions: state.profile.exclusions,
        status: "completed",
        snapshot,
      });
    const search = googleService(
      api,
      owner,
      workspaceId,
      projectId,
      randomBytes(32).toString("base64"),
    );
    const grant = await search.connect(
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
    const link = await search.link(grant, {
      service: "search",
      id: url,
      siteUrl: url,
      name: "Studio",
      timeZone: "UTC",
      streamId: null,
    });
    const entry = {
      page,
      checkedAt: now.toISOString(),
      indexedAt: ago(10).toISOString(),
      error: null,
      verdict: "PASS",
      coverage: null,
      lastCrawledAt: null,
    };
    const indexing = {
      state: {
        pages: [entry],
        issue: null,
        confirmed: [],
        checkedAt: now.toISOString(),
      },
    };
    await admin.db
      .update(propertyLinks)
      .set({ from: date(35), to: date(3), syncedAt: now, indexing })
      .where(eq(propertyLinks.id, link));
    await admin.db
      .update(syncCursors)
      .set({ status: "ready" })
      .where(eq(syncCursors.linkId, link));
    const row = {
      ...scope,
      linkId: link,
      published: true,
      source: "",
      clicks: 1,
      impressions: 30,
      position: 2,
      dimension: "",
      key: "",
      report: "totals" as const,
    };
    await admin.db
      .insert(searchDaily)
      .values([
        { ...row, date: date(4) },
        { ...row, date: date(3) },
        { ...row, date: date(5), provisional: true },
        { ...row, date: date(6), published: false },
        { ...row, date: date(7), key: page, dimension: page, report: "pages" },
        ...Array.from({ length: 100 }, (_, i) => ({
          ...row,
          date: date(3),
          key: page + i,
          dimension: "page" + i,
          report: "pages" as const,
        })),
      ]);
    const passId = randomUUID(),
      proposalId = randomUUID(),
      actionId = randomUUID();
    await admin.db.execute(
      sql`insert into detection_passes(workspace_id,project_id,id,analyzed_at,summary) values(${workspaceId},${projectId},${passId},now(),'{}')`,
    );
    await admin.db
      .execute(sql`insert into proposals(workspace_id,project_id,id,key,pass_id,evidence_pass_id,digest,position,data)
      values(${workspaceId},${projectId},${proposalId},'guide',${passId},${passId},'guide',1,'{}')`);
    await admin.db
      .execute(sql`insert into actions(workspace_id,project_id,id,proposal_id,accepted_by,owner_id,owner_name,plan)
      values(${workspaceId},${projectId},${actionId},${proposalId},${owner.id},${owner.id},${owner.name},'{"proposal":{"findings":[{"evidence":[{"kind":"keyword","label":"language learning"}]}]}}')`);
    const deploy = (days: number, rollback: boolean) =>
      admin.db
        .execute(sql`insert into deployments(workspace_id,project_id,action_id,url,after_id,published_at,verified_at,proof,baseline)
      values(${workspaceId},${projectId},${actionId},${page + "/"},${randomUUID()},${ago(days)},${ago(days - 1)},${JSON.stringify({ newPage: !rollback, rollback, afterHash: "verified" })}::jsonb,'{}')`);
    await deploy(28, false);
    const observation = await read();
    expect(observation.history).toEqual([
      { date: date(4), impressions: 30, pages: [] },
      { date: date(3), impressions: 30, pages: null },
    ]);
    expect(observation.articles).toHaveLength(2);
    expect(observation.articles[0]).toMatchObject({
      managed: true,
      page,
      publishedAt: ago(28).toISOString(),
      indexedAt: entry.indexedAt,
      keyword: "language learning",
    });
    expect(observation.articles[1]?.managed).toBeFalse();
    await deploy(8, false);
    expect((await read()).articles[0]?.indexedAt).toBeNull();
    await deploy(7, true);
    expect((await read()).articles.filter((a) => a.managed)).toHaveLength(0);
    await search.unlink(link);
    expect((await read()).history).toEqual([]);
  } finally {
    await admin.db
      .delete(authSchema.user)
      .where(eq(authSchema.user.id, owner.id));
    await Promise.all([api.close(), admin.close()]);
  }
});
