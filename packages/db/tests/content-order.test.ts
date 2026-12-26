import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { judgeAnswers, modelTask } from "@repo/contracts";
import {
  compareIdeas,
  demandScore,
  nearTitles,
  nextPick,
  pickResult,
  pickTask,
  preflight,
  reserveFor,
  spacedIdea,
} from "../src/content-order";
import { eq } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { authSchema, openDatabase, workspaceService } from "../src";
import { contentIdeas, type Idea } from "../src/content-schema";
import { promoteReserve, readIdeas } from "../src/content-store";
import { tenant } from "../src/tenant";
import { day } from "../src/keyword-rules";
import type {
  ResearchHistory,
  ResearchProfile,
} from "../src/research-choices-history";
import { profile, url } from "./inventory-fixture";

const now = new Date("2026-12-12T07:00:00Z");
const yesterday = new Date(+now - day);
const projectId = randomUUID();
const workspaceId = randomUUID();
const site: ResearchProfile = {
  name: profile.name,
  url,
  domain: new URL(url).hostname,
  about: profile.short,
  details: profile.long,
  language: profile.language,
  market: "US",
  categories: profile.categories,
  tags: profile.tags,
  blockedTopics: ["placement tests"],
};
const history: ResearchHistory = {
  pages: [],
  topics: [],
  approved: [],
  tracked: [],
  rejected: [],
  search: [],
};

function idea(keyword: string, fields: Partial<Idea>): Idea {
  return {
    workspaceId,
    projectId,
    id: randomUUID(),
    site: url,
    runId: null,
    keyword,
    title: keyword,
    source: "discovery",
    status: "approved",
    createdAt: now,
    changedAt: now,
    startedAt: null,
    reason: null,
    rationale: null,
    volume: null,
    difficulty: null,
    fit: null,
    intent: null,
    cluster: null,
    rank: null,
    position: null,
    verification: null,
    ...fields,
  };
}

test("explicit order precedes owner requests, then demand adjusted for difficulty and age", () => {
  const first = idea("verb tenses", { position: 1 });
  const second = idea("grammar", { position: 2, source: "owner" });
  const oldest = idea("syllables", { source: "owner", createdAt: yesterday });
  const newest = idea("vocabulary", { source: "owner", volume: 10000 });
  const easy = idea("common mistakes", { volume: 590, difficulty: 0 });
  const hard = idea("sentence structure", { volume: 720, difficulty: 9 });
  const prior = idea("speaking", {
    createdAt: yesterday,
    volume: 720,
    difficulty: 9,
  });
  const unknown = idea("spelling", { volume: 700 });
  const unmeasured = idea("pronunciation", { difficulty: 0 });
  const ordered = [
    first,
    second,
    oldest,
    newest,
    easy,
    prior,
    hard,
    unknown,
    unmeasured,
  ];
  expect([...ordered].reverse().sort(compareIdeas)).toEqual(ordered);
  expect(demandScore(unknown)).toBe(200);
  expect(demandScore(unmeasured)).toBe(0);
  expect(unknown.difficulty).toBeNull();
  expect(demandScore({ volume: 600, difficulty: 120 })).toBe(100);
  expect(demandScore({ volume: 600, difficulty: -1 })).toBe(600);
});

test("reserve fills only the visible shortfall from older runs and then from lower ranks", () => {
  const live = ["verbs", "idioms", "articles"].map((keyword) =>
    idea(keyword, {}),
  );
  const active = idea("nouns", { status: "scheduled", startedAt: now });
  const earlier = idea("adjectives", {
    status: "pending",
    source: "search",
    createdAt: yesterday,
    rank: 8,
  });
  const next = idea("pronouns", { status: "pending", rank: 1 });
  const pending = [
    idea("spelling", { source: "agent", status: "pending", rank: 0 }),
    idea("prepositions", { status: "pending", rank: null }),
    idea("adverbs", { status: "pending", rank: 2 }),
    idea("conjunctions", { status: "parked", rank: 0 }),
    next,
    earlier,
  ];
  const rows = [...live, active, ...pending];
  expect(reserveFor(rows, 3)).toEqual([earlier, next]);
  expect(reserveFor(rows, 4).map((i) => i.keyword)).toEqual([
    "adjectives",
    "pronouns",
    "adverbs",
    "prepositions",
  ]);
  expect(
    reserveFor(
      [...live, active, idea("past", {}), idea("future", {}), ...pending],
      3,
    ),
  ).toHaveLength(0);
});

test("promotion persists only eligible research ideas, respects site boundaries and tolerates a repeated pass", async () => {
  const runtime = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const uri of [runtime.DATABASE_URL, DATABASE_URL_UNPOOLED])
    if (!["localhost", "127.0.0.1"].includes(new URL(uri).hostname))
      throw new Error("Content tests require local PostgreSQL");
  const admin = openDatabase({
    DATABASE_URL: DATABASE_URL_UNPOOLED,
    DATABASE_POOL_MAX: 1,
  });
  const api = openDatabase(runtime);
  const owner = {
    id: randomUUID(),
    email: randomUUID() + "@example.org",
    name: "Studio",
    emailVerified: true,
    createdAt: new Date(),
  };
  try {
    await api.db.insert(authSchema.user).values(owner);
    const workspace = workspaceService(api, owner);
    const { id: workspaceId } =
      await workspace.createWorkspace("Language courses");
    const { id: projectId } = await workspace.createProject(
      workspaceId,
      "Studio",
    );
    const scope = { workspaceId, projectId };
    const other = "https://classes.example.org/";
    const access = tenant(api, owner);
    await access.scoped(workspaceId, projectId, "write", async (tx) => {
      const pending = [
        idea("placement test", { source: "discovery" }),
        idea("english vocabulary", { source: "agent" }),
        idea("business english", { source: "search" }),
        idea("spanish conversation", { site: other }),
      ].map((row) => ({ ...row, ...scope, status: "pending" as const }));
      await tx.insert(contentIdeas).values(pending);
      const rows = await readIdeas(tx, scope, url);
      expect(rows).toHaveLength(3);
      const promote = () =>
        promoteReserve(tx, scope, url, rows, 2, site.blockedTopics, now);
      expect(await promote()).toBe(1);
      expect(await promote()).toBe(0);
    });
    await access.scoped(workspaceId, projectId, "read", async (tx) => {
      const rows = await readIdeas(tx, scope, url);
      expect(
        rows.filter((i) => i.status === "approved").map((i) => i.keyword),
      ).toEqual(["business english"]);
      expect((await readIdeas(tx, scope, other))[0]?.status).toBe("pending");
    });
  } finally {
    await admin.db
      .delete(authSchema.user)
      .where(eq(authSchema.user.id, owner.id));
    await Promise.all([api.close(), admin.close()]);
  }
});

test("preflight rejects a decoded occupied address, an existing title, and excluded terms in any order", () => {
  const page = {
    url: url + "guides/caf%C3%A9-vocabulary/?ref=home#lesson",
    title: "French at work!",
    keywords: [],
  };
  const pages = { ...history, pages: [page] };
  expect(preflight(idea("café vocabulary", {}), site, pages)).toContain(
    page.url,
  );
  expect(
    preflight(
      idea("business french", { title: "French at work" }),
      site,
      pages,
    ),
  ).toContain(page.url);
  expect(preflight(idea("test for placement", {}), site, pages)).toContain(
    "placement tests",
  );
  expect(preflight(idea("placement options", {}), site, pages)).toBeNull();
  expect(
    preflight(idea("café vocabulary practice", {}), site, pages),
  ).toBeNull();
});

test("ranked queries require enough overlap, a known top twenty position and a top twenty impression rank", () => {
  const item = idea("learn italian at work", {});
  const exact = {
    query: "learn italian at work online",
    impressions: 12,
    position: 20,
  };
  const check = (queries: ResearchHistory["search"][number]["queries"]) =>
    preflight(item, site, {
      ...history,
      search: [{ date: "2026-12-11", queries }],
    });
  expect(check([exact])).toContain(exact.query);
  expect(check([{ ...exact, position: 20.01 }])).toBeNull();
  expect(check([{ ...exact, position: 0 }])).toBeNull();
  expect(
    check([{ ...exact, query: "learn italian at work online today" }]),
  ).toBeNull();
  const others = Array.from({ length: 20 }, (_, i) => ({
    ...exact,
    query: "italian lesson " + i,
    impressions: 20 + i,
  }));
  expect(check([exact, ...others])).toBeNull();
  expect(check([exact, ...others.slice(1)])).toContain(exact.query);
});

test("recent starts defer similar subjects for 21 days and retain the first when all overlap", () => {
  const recent = idea("italian exercises", {
    status: "published",
    startedAt: new Date(+now - 21 * day),
  });
  const a = idea("italian exercises guide", {});
  const b = idea("german spelling", {});
  const rows = [a, b, recent];
  expect(spacedIdea([a, b], rows, now)).toBe(b);
  expect(spacedIdea([a, b], rows, new Date(+now + 1))).toBe(a);
  expect(spacedIdea([a, idea("italian exercises tips", {})], rows, now)).toBe(
    a,
  );
  const extras = [
    "grammar",
    "idioms",
    "levels",
    "teachers",
    "phrases",
    "classes",
    "tutors",
  ].map((keyword) => idea(keyword, {}));
  expect(spacedIdea([a, b], [...rows, ...extras], now)).toBe(b);
  expect(
    spacedIdea(
      [a, b],
      [...rows, ...extras, idea("italian exercises online", {})],
      now,
    ),
  ).toBe(a);
});

test("a forecast skips refused picks in worker order and stops at four refusals including previous attempts", () => {
  const queue = ["reading", "writing", "spelling", "grammar", "listening"].map(
    (keyword) => idea(keyword, {}),
  );
  const pages = queue
    .slice(0, 4)
    .map((row) => ({ title: row.title, url: url + row.keyword, keywords: [] }));
  const checks = new Map<string, string>();
  for (const row of queue) {
    const reason = preflight(row, site, { ...history, pages });
    if (reason) checks.set(row.id, reason);
  }
  expect(nextPick(queue, queue, now, checks, 0)).toEqual({
    first: queue[0],
    next: undefined,
  });
  expect(nextPick(queue.slice(1), queue, now, checks, 1).next).toBeUndefined();
  expect(nextPick(queue.slice(1), queue, now, checks, 0).next).toBe(queue[4]);
  expect(nextPick(queue.slice(4), queue, now, checks, 3).next).toBe(queue[4]);
  expect(nextPick([], queue, now, checks, 0).next).toBeUndefined();
});

test("the pick task judges the nearest titles with inclusive topic and duplicate thresholds", () => {
  const keyword = "business english";
  const titles = nearTitles(keyword, site.language, [
    "Italian punctuation",
    "Business vocabulary",
    "Business English basics",
  ]);
  expect(titles).toEqual(["Business English basics", "Business vocabulary"]);
  const task = modelTask.parse(pickTask(keyword, site, titles));
  if (task.kind !== "judge") throw new Error("Expected a topic judgment");
  const review = (fit: number, same: number) => {
    const result = judgeAnswers(task.questions, {
      intent: { choice: "informational" },
      on_topic: { noul: fit },
      same_0: { noul: same },
      same_1: { noul: 0.1 },
    });
    if (!result.answers) throw new Error(result.error);
    return result.answers;
  };
  expect(pickResult(review(0.3, 0.1), titles).reason).toContain("outside");
  expect(pickResult(review(0.31, 0.7), titles).reason).toContain(titles[0]!);
  expect(pickResult(review(0.31, 0.69), titles)).toEqual({
    reason: null,
    intent: "informational",
  });
  expect(() =>
    pickResult(review(1, 0), [...titles, "English classes"]),
  ).toThrow("Missing page comparison");
  expect(() => pickResult({}, titles)).toThrow("Incomplete topic review");
});
