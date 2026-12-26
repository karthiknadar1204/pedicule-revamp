import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { authSchema, googleService, openDatabase } from "../src";
import { analyzeAlerts } from "../src/alert-analysis";
import { connect } from "../src/connection";
import type { ProviderScope } from "../src/provider-targets";
import { tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Alert tests require isolated PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const actor = {
  id,
  name: "Alert owner",
  email: id + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};
let scope: ProviderScope;
const { scoped } = tenant(api, actor);
const analyze = (date: string, threshold: number) =>
  scoped(scope.workspaceId, scope.projectId, "read", (tx) =>
    analyzeAlerts(tx, scope, {
      through: new Date(date + "T06:00:00Z"),
      timeZone: "Asia/Kolkata",
      threshold,
    }),
  );

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(actor);
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    "stage22",
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  scope = JSON.parse(result.stdout.toString()) as ProviderScope;
}, 30000);

afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([api.close(), db.close()]);
});

test("22B suppresses a 16-point decline inside a 20-point band and withholds untested comparisons", async () => {
  const early = await analyze("2026-01-15", 15);
  expect(early.some((a) => a.kind === "visibility")).toBe(false);
  const noisy = await analyze("2026-01-22", 15);
  const visibility = noisy.find((a) => a.kind === "visibility");
  expect(visibility).toMatchObject({ active: false, drop: 16 });
  expect(visibility?.detail).toContain("±20.0");
  expect(noisy.filter((a) => a.active)).toHaveLength(0);
});

test("22B limits the weight of oversampled questions and suppresses citation changes during lost capture", async () => {
  const alerts = await analyze("2025-10-22", 15);
  expect(alerts.find((a) => a.kind === "visibility")).toMatchObject({
    active: false,
    drop: 20,
  });
  expect(alerts.filter((a) => a.active).map((a) => a.kind)).toEqual([
    "capture",
  ]);
});

test("22B detects a 20-point drop over a 10-point band for one assistant only and skips branded or changed settings", async () => {
  const alerts = await analyze("2026-02-12", 15);
  const visibility = alerts.filter((a) => a.kind === "visibility");
  expect(visibility).toHaveLength(1);
  expect(visibility[0]).toMatchObject({
    active: true,
    drop: 20,
    key: "visibility:GPT-5.4 nano + web",
  });
  expect(visibility[0]?.detail).toContain("±10.0");
  expect(visibility[0]?.detail).toContain("200 and 200 answers");
  expect(alerts.find((a) => a.kind === "citations")).toMatchObject({
    active: true,
    drop: 20,
  });
  expect(alerts.find((a) => a.kind === "coverage")).toMatchObject({
    active: true,
    key: "coverage:GPT-5.4 nano",
  });
  expect(alerts.some((a) => a.kind === "capture")).toBe(true);
  expect(alerts.some((a) => a.kind === "failure")).toBe(true);
  const equal = await analyze("2026-02-12", 20);
  expect(equal.find((a) => a.kind === "visibility")?.active).toBe(false);
});

test("22B keeps missing capture, failed runs and low coverage separate from performance after the local day closes", async () => {
  const alerts = (await analyze("2026-02-19", 15)).filter((a) => a.active);
  expect(alerts.map((a) => a.kind)).toContain("capture");
  expect(alerts.map((a) => a.kind)).toContain("failure");
  expect(alerts.map((a) => a.kind)).toContain("coverage");
  expect(alerts.every((a) => a.drop === null)).toBe(true);
});

test("22B distinguishes loss of a Google grant, a provider quota pause and a manual pause", async () => {
  const { workspaceId, projectId } = scope;
  const store = googleService(
    api,
    actor,
    workspaceId,
    projectId,
    randomBytes(32).toString("base64"),
  );
  const grant = await store.connect(
    {
      subject: randomUUID(),
      email: actor.email,
      services: ["search"],
      scopes: ["webmasters.readonly"],
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 3600000),
    },
    ["search"],
  );
  await store.link(grant, {
    service: "search",
    id: "https://reports.invalid/",
    siteUrl: "https://reports.invalid/",
    name: "Reports",
    timeZone: "America/Los_Angeles",
    streamId: null,
  });
  await db`update google_grants set reconnect=true where id=${grant}`;
  await db`insert into schedules(workspace_id,project_id,owner_id,hostname,quote_id,request_key,timing,missed,cap_micros,template,status,reason)
    select workspace_id,project_id,creator_id,'reports.invalid',id,gen_random_uuid(),
    '{"timeZone":"UTC","cadence":"weekly","time":"12:00"}','skip',100,'[]','paused','OPENAI_QUOTA_EXHAUSTED'
    from spend_quotes where project_id=${projectId} limit 1`;
  const alerts = await analyze("2026-01-22", 15);
  expect(
    alerts
      .filter((a) => a.active)
      .map((a) => a.kind)
      .sort(),
  ).toEqual(["budget", "grant"]);
  await db`update google_grants set reconnect=false where id=${grant}`;
  await db`update schedules set reason=null where project_id=${projectId}`;
  const restored = await analyze("2026-01-22", 15);
  expect(restored.filter((a) => a.active)).toHaveLength(0);
});
