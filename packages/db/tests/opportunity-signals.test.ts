import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  authSchema,
  investigationService,
  libraryService,
  openDatabase,
  reportService,
} from "../src";
import { connect } from "../src/connection";
import { opportunitySignals } from "../src/opportunity-signals";
import { tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const uri of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(uri).hostname))
    throw new Error("Opportunity tests require isolated PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const user = {
  id,
  name: "Discovery",
  email: id + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(user);
});
afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([db.close(), api.close()]);
});

function seed(...params: string[]) {
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    ...params,
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  return result.stdout.toString();
}

function project(name: string) {
  const { workspaceId, projectId } = JSON.parse(seed("stage20", name)) as {
    workspaceId: string;
    projectId: string;
  };
  const args = [api, user, workspaceId, projectId] as const;
  const read = () =>
    tenant(api, user).scoped(workspaceId, projectId, "read", (tx) =>
      opportunitySignals(tx, { workspaceId, projectId, country: "US" }),
    );
  return {
    projectId,
    read,
    library: libraryService(...args),
    reports: reportService(...args),
    pages: investigationService(...args),
  };
}

test("approved questions retain successful target and market evidence without treating absent citations as losses", async () => {
  const { read, library, projectId } = project("groups");
  const questions = await read();
  expect(questions).toHaveLength(10);
  for (const question of questions) {
    expect(question).toMatchObject({
      answers: 3,
      misses: 3,
      markets: ["India"],
      targets: 1,
      recommended: [],
      lostCitations: 0,
      comparisons: [],
    });
    expect(new Set(question.observationIds).size).toBe(3);
  }
  expect(await read()).toEqual(questions);
  const [first] = await library.prompts();
  await library.review({ items: [first!], status: "paused" });
  const after = await read();
  expect(after).toHaveLength(9);
  expect(after.map((q) => q.id)).not.toContain(first!.id);
  await db`update checks set created_at=now()-interval '35 days' where project_id=${projectId}`;
  const stale = await read();
  expect(
    stale.every(
      (q) => !q.answers && !q.misses && !q.targets && !q.observationIds.length,
    ),
  ).toBe(true);
}, 30000);

test("citation loss requires comparable observations before and after a decline", async () => {
  const { read, projectId } = project("lost");
  const questions = await read();
  expect(questions.filter((q) => q.lostCitations === 1)).toHaveLength(3);
  await db`update checks set capture=jsonb_set(capture,'{citationsComplete}','false') where project_id=${projectId} and ordinal>=6`;
  expect((await read()).every((q) => !q.lostCitations)).toBe(true);
}, 30000);

test("a cited article must have a recent verified omission, and competitor recommendations require a confirmed mention", async () => {
  const { read, projectId, reports, pages } = project("publisher");
  const article = "https://blog.magazine.invalid/guide";
  await db`update answer_sources set data=replace(data::text,'https://magazine.invalid/guide',${article})::jsonb
    where project_id=${projectId}`;
  const initial = await read();
  expect(
    initial.every((q) => !q.comparisons.length && !q.recommended.length),
  ).toBe(true);
  await db`insert into judgments(workspace_id,project_id,answer_id,revision,position,data)
    select workspace_id,project_id,id,1,1,'{"name":"Orbit","tone":"positive","recommended":true}'::jsonb
    from answers where project_id=${projectId} and data->>'text' like 'Orbit%'`;
  const withRecommendations = (await read()).filter((q) =>
    q.recommended.includes("Orbit"),
  );
  expect(withRecommendations).toHaveLength(3);
  expect(withRecommendations.every((q) => q.observationIds.length === 5)).toBe(
    true,
  );
  const { snapshotId } = await reports.report({ cohort: "all" });
  async function inspect(example: string) {
    const task = await pages.inspect(snapshotId, {
      url: article,
      market: "India",
      requestKey: randomUUID(),
    });
    seed("sources", task.id, example);
    return (await read()).flatMap((q) => q.comparisons);
  }
  expect(await inspect("owned")).toEqual([]);
  expect(await inspect("omission")).toEqual([article, article, article]);
  await db`update competitors set data=jsonb_set(data,'{domains}','["www.magazine.invalid"]') where project_id=${projectId}`;
  expect((await read()).flatMap((q) => q.comparisons)).toEqual([]);
  expect(
    (await read()).filter((q) => q.recommended.includes("Orbit")),
  ).toHaveLength(3);
  await db`update competitors set data=jsonb_set(data,'{domains}','["othermagazine.invalid"]') where project_id=${projectId}`;
  expect((await read()).flatMap((q) => q.comparisons)).toHaveLength(3);
  await db`insert into project_domains(workspace_id,project_id,hostname)
      select workspace_id,project_id,'magazine.invalid' from site_profiles where project_id=${projectId}`;
  expect((await read()).flatMap((q) => q.comparisons)).toEqual([]);
  await db`delete from project_domains where project_id=${projectId} and hostname='magazine.invalid'`;
  expect(await inspect("unavailable")).toEqual([]);
  await db`update competitors set data=jsonb_set(data,'{confirmed}','false') where project_id=${projectId}`;
  expect((await read()).every((q) => !q.recommended.length)).toBe(true);
}, 30000);
