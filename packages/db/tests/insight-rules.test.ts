import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import type { Finding, InsightReport } from "@repo/contracts";
import {
  authSchema,
  insightService,
  investigationService,
  openDatabase,
  reportService,
} from "../src";
import { connect } from "../src/connection";
import { required } from "../src/tenant";
import { support } from "../src/insight-rules";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const uri of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(uri).hostname))
    throw new Error("Insight cases require isolated PostgreSQL");
const api = openDatabase(config);
const owner = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const actor = {
  id,
  name: "Evidence",
  email: id + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
beforeAll(async () => {
  await api.db.insert(authSchema.user).values(actor);
});
afterAll(async () => {
  await owner`delete from "user" where id=${id}`;
  await Promise.all([api.close(), owner.close()]);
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
function setup(scenario: string) {
  const { workspaceId, projectId } = JSON.parse(seed("stage20", scenario)) as {
    workspaceId: string;
    projectId: string;
  };
  const args = [api, actor, workspaceId, projectId] as const;
  return {
    projectId,
    insights: insightService(...args),
    reports: reportService(...args),
    pages: investigationService(...args),
  };
}
function select(report: InsightReport, rule: Finding["rule"]) {
  return report.proposals
    .flatMap((p) => p.findings)
    .filter((f) => f.rule === rule);
}

test("20A counts citing answers once and requires both a twofold lead and twenty more citations", async () => {
  const { insights } = setup("large");
  const large = select(await insights.refresh(), "rival_advantage");
  expect(large).toHaveLength(1);
  expect(large[0]?.level).toBe("action");
  expect(large[0]?.reason).toContain(
    "50 of 50 answers cited Orbit, compared with 20 for Acme",
  );
  expect(new Set(large[0]?.evidence.map((e) => e.answerId)).size).toBe(50);
  expect(
    select(await setup("small").insights.refresh(), "rival_advantage"),
  ).toEqual([]);
}, 30000);

test("20B groups eight related questions separately from privacy, with stable decisions and evidence on replay", async () => {
  const { insights, projectId } = setup("groups");
  const report = await insights.refresh();
  expect(report.proposals).toHaveLength(2);
  expect(report.proposals.map((p) => p.level)).toEqual(["action", "action"]);
  const sizes = report.proposals.map(
    (p) =>
      new Set(p.findings.flatMap((f) => f.evidence.map((e) => e.promptId)))
        .size,
  );
  expect(sizes).toEqual([8, 2]);
  expect(report.proposals[1]?.title).toContain("privacy policy");
  expect((await insights.refresh()).proposals).toEqual(report.proposals);
  const [counts] =
    await owner`select (select count(*)::int from findings where project_id=${projectId}) as findings,
 (select count(*)::int from finding_evidence where project_id=${projectId}) as evidence,
 (select count(*)::int from checks where project_id=${projectId}) as checks`;
  expect(counts).toEqual({ findings: 2, evidence: 30, checks: 30 });
}, 30000);

test("20C uses the latest inspected version and withdraws unsupported publisher requests", async () => {
  const { insights, reports, pages, projectId } = setup("publisher");
  const { snapshotId } = await reports.report({ cohort: "all" });
  const article = "https://magazine.invalid/guide";
  const first = required(
    select(await insights.refresh(), "external_article")[0],
  );
  expect(first.level).toBe("review");
  expect(first.reason).toContain("12 named a competitor");
  async function inspect(example: string) {
    const task = await pages.inspect(snapshotId, {
      url: article,
      market: "India",
      requestKey: randomUUID(),
    });
    seed("sources", task.id, example);
    const current = select(await insights.refresh(), "external_article");
    if (current.length)
      expect(current[0]?.evidence.at(-1)?.versionId).toBe(task.id);
    return current;
  }
  expect(await inspect("owned")).toEqual([]);
  expect((await inspect("omission"))[0]?.level).toBe("action");
  expect((await inspect("unavailable"))[0]?.level).toBe("review");
  await owner`update checks set capture=jsonb_set(capture,'{citationsComplete}','false') where project_id=${projectId}`;
  const latest = await insights.refresh();
  expect(select(latest, "external_article")).toEqual([]);
  expect(select(latest, "data_quality")[0]?.level).toBe("warning");
}, 30000);

test("lost citations require matching repeat questions in successive periods", async () => {
  const { insights, projectId } = setup("lost");
  expect(
    select(await insights.refresh(), "lost_citation")[0]?.denominator,
  ).toBe(9);
  await owner`update checks set input=jsonb_set(input,'{route,supplier}','"google"') where project_id=${projectId} and ordinal>=6`;
  expect(select(await insights.refresh(), "lost_citation")).toEqual([]);
});

test("compares buyer stages for the same product and intended page", async () => {
  const { insights } = setup("journey");
  const weak = select(await insights.refresh(), "weak_journey");
  expect(weak).toHaveLength(1);
  expect(weak[0]?.reason).toContain("0% of awareness answers versus 100%");
  expect(weak[0]?.denominator).toBe(6);
}, 30000);

test("repeats and generated variants do not substitute for independent questions or scheduled periods", () => {
  const rows = ["01", "02", "03"].map((day, i) => ({
    day: "2026-12-" + day,
    interval: 1,
    question: "Which tool " + i + "?",
    source: "manual" as const,
  }));
  expect(support(rows).level).toBe("action");
  expect(support(rows.map((r) => ({ ...r, interval: 7 }))).level).toBe(
    "review",
  );
  expect(
    support(rows.map((r) => ({ ...r, question: "Same question" }))).level,
  ).toBe("watch");
  expect(support(rows.map((r) => ({ ...r, source: "variant" }))).level).toBe(
    "watch",
  );
  expect(
    support([...rows, { ...rows[0]!, interval: 7, day: "2026-12-08" }]).level,
  ).toBe("action");
});
