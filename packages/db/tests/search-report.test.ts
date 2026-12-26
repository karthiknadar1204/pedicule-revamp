import { afterAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  searchIntelligence,
  type SearchFilters,
  type SearchArticle,
} from "@repo/contracts";
import { eq } from "drizzle-orm";
import {
  authSchema,
  openDatabase,
  workspaceService,
  googleService,
} from "../src";
import { propertyLinks, searchDaily, syncCursors } from "../src/google-schema";
import { loadSearch } from "../src/search-report";
import { tenant } from "../src/tenant";

const runtime = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [runtime.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Search report fixtures require local PostgreSQL");
const admin = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const api = openDatabase(runtime);
const actor = {
  id: randomUUID(),
  name: "Search owner",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const site = "https://photos.invalid/";
const page = site + "blog/background";
const article: SearchArticle = {
  page,
  title: "White backgrounds",
  keyword: "white background",
  publishedAt: "2025-11-14",
  indexedAt: "2025-12-01",
};
afterAll(async () => {
  await admin.db
    .delete(authSchema.user)
    .where(eq(authSchema.user.id, actor.id));
  await Promise.all([api.close(), admin.close()]);
});

test("Search Console totals, exact keyword history and segmented pair histories use the selected project’s published rows", async () => {
  await api.db.insert(authSchema.user).values(actor);
  const org = workspaceService(api, actor);
  const { id: workspaceId } = await org.createWorkspace("Search reports");
  const { id: projectId } = await org.createProject(workspaceId, "Photos");
  const scope = { workspaceId, projectId };
  const service = googleService(
    api,
    actor,
    workspaceId,
    projectId,
    randomBytes(32).toString("base64"),
  );
  const grant = await service.connect(
    {
      subject: randomUUID(),
      email: actor.email,
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 60000),
      services: ["search"],
      scopes: ["webmasters.readonly"],
    },
    ["search"],
  );
  const linkId = await service.link(grant, {
    service: "search",
    id: "sc-domain:photos.invalid",
    name: "Photos",
    siteUrl: site,
    timeZone: "America/Los_Angeles",
    streamId: null,
  });
  const first = "2026-01-01",
    second = "2026-01-02",
    end = "2026-01-03";
  const base = {
    ...scope,
    linkId,
    published: true,
    source: "",
    clicks: 0,
    impressions: 10,
    position: 2,
  };
  const pair = {
    ...base,
    report: "pairs",
    key: article.keyword!,
    source: page,
    country: "ind",
    device: "MOBILE",
  } as const;
  await admin.db
    .update(propertyLinks)
    .set({
      from: "2025-11-01",
      to: end,
      pairsFrom: "2025-11-01",
      pairsTo: end,
      syncedAt: new Date(),
    })
    .where(eq(propertyLinks.id, linkId));
  await admin.db
    .update(syncCursors)
    .set({ status: "ready" })
    .where(eq(syncCursors.linkId, linkId));
  await admin.db.insert(searchDaily).values([
    {
      ...base,
      date: first,
      report: "totals",
      key: "",
      dimension: "",
      impressions: 100,
      clicks: 1,
    },
    {
      ...base,
      date: second,
      report: "totals",
      key: "",
      dimension: "",
      impressions: 120,
      clicks: 8,
    },
    {
      ...base,
      date: end,
      report: "totals",
      key: "",
      dimension: "",
      impressions: 200,
      clicks: 3,
      provisional: true,
    },
    {
      ...base,
      date: first,
      report: "queries",
      key: " White Background ",
      dimension: "one",
      impressions: 15,
      position: 7.6,
    },
    {
      ...base,
      date: first,
      report: "pages",
      key: page + "?ref=site",
      dimension: "one",
      impressions: 25,
    },
    {
      ...base,
      date: first,
      report: "hours",
      key: first + "T12:00:00-08:00",
      dimension: "one",
      impressions: 4000,
    },
    { ...pair, date: first, dimension: "one" },
    {
      ...pair,
      date: second,
      dimension: "one",
      source: page + "/?ref=listing",
      impressions: 90,
      position: 12,
      clicks: 3,
    },
    {
      ...pair,
      date: first,
      dimension: "two",
      country: "usa",
      device: "DESKTOP",
      impressions: 30,
    },
    {
      ...pair,
      date: first,
      dimension: "three",
      published: false,
      impressions: 10000,
    },
  ]);
  const link = (await service.status()).links[0]!;
  const read = (filters: SearchFilters, items: SearchArticle[]) =>
    tenant(api, actor).scoped(workspaceId, projectId, "read", async (tx) =>
      searchIntelligence.parse(
        await loadSearch(
          tx,
          scope,
          site,
          link,
          filters,
          items,
          "2026-01-04",
          0,
        ),
      ),
    );
  const full = await read({}, [article]);
  expect(full.to).toBe(second);
  expect(full.metrics).toMatchObject({ clicks: 9, impressions: 220 });
  expect(full.queries[0]?.current.impressions).toBe(15);
  expect(full.pages[0]?.current.impressions).toBe(25);
  expect(full.pairs[0]?.current.impressions).toBe(130);
  expect(full.ranks[0]).toMatchObject({ current: 8, lastSeen: first });
  expect(full.countries).toEqual(["ind", "usa"]);
  expect(full.devices).toEqual(["DESKTOP", "MOBILE"]);
  expect(full.road).toBeNull();
  const filtered = await read(
    {
      from: first,
      to: second,
      country: "ind",
      device: "MOBILE",
    },
    [article],
  );
  expect(filtered.metrics).toMatchObject({
    clicks: 3,
    impressions: 100,
    position: 11,
  });
  expect(filtered.pairs).toHaveLength(1);
  expect(filtered.pairs[0]?.history).toHaveLength(2);
  expect(filtered.ranks[0]?.current).toBe(11);
  expect(filtered.refresh).toEqual([]);
  expect(
    (
      await read(
        { from: first, to: second, country: "usa", device: "MOBILE" },
        [article],
      )
    ).reportedDays,
  ).toBe(0);
  const partial = await read({ from: end }, [article]);
  expect(partial.daily[0]).toMatchObject({ reported: true, provisional: true });
  expect(partial.partial).toBe(true);
  expect(partial.comparable).toBe(false);
  await admin.db.insert(searchDaily).values([
    {
      ...base,
      date: second,
      report: "queries",
      key: article.keyword!,
      dimension: "target",
      impressions: 20,
      clicks: 2,
      position: 8,
    },
    ...Array.from({ length: 255 }, (_, index) => ({
      ...base,
      date: second,
      report: "queries" as const,
      key: "photo " + index,
      dimension: "query " + index,
      impressions: 40,
    })),
  ]);
  const crowded = await read({}, [article]);
  expect(crowded.truncated).toBe(true);
  expect(crowded.queries).toHaveLength(250);
  expect(crowded.queries.some((row) => row.query === article.keyword)).toBe(
    false,
  );
  expect(crowded.ranks[0]?.lastSeen).toBe(second);
  expect(crowded.refresh[0]).toMatchObject({
    query: article.keyword,
    impressions: 35,
  });
  await admin.db.insert(searchDaily).values([
    {
      ...pair,
      date: first,
      dimension: "unrelated",
      source: site + "other",
      key: "other query",
      impressions: 300,
    },
    {
      ...pair,
      date: first,
      dimension: "competitor",
      source: "https://another.invalid/blog/background",
      key: "other domain",
      impressions: 400,
    },
    {
      ...pair,
      date: first,
      dimension: "small",
      key: "next query",
      impressions: 110,
    },
    {
      ...pair,
      date: first,
      dimension: "provisional",
      key: "unconfirmed",
      impressions: 900,
      provisional: true,
    },
  ]);
  const inferred = await read({}, [{ ...article, keyword: null }]);
  expect(inferred.ranks.map((r) => r.query)).toEqual([article.keyword!]);
  expect(inferred.refresh[0]).toMatchObject({
    query: article.keyword,
    impressions: 35,
  });
  const unmatched = await read({}, [
    { ...article, keyword: null, page: site + "unknown" },
  ]);
  expect(unmatched.ranks).toEqual([]);
  expect(unmatched.refresh).toEqual([]);
  const provided = await read({}, [
    { ...article, keyword: "assigned keyword" },
  ]);
  expect(provided.ranks.map((row) => row.query)).toEqual(["assigned keyword"]);
  const { id: other } = await org.createProject(workspaceId, "Other");
  await expect(
    tenant(api, actor).scoped(workspaceId, other, "read", (tx) =>
      loadSearch(
        tx,
        { workspaceId, projectId: other },
        site,
        link,
        {},
        [],
        "2026-01-04",
        0,
      ),
    ),
  ).rejects.toMatchObject({ status: 404 });
});
