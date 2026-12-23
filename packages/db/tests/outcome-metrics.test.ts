import { afterAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { authSchema, googleService, openDatabase } from "../src";
import { connect } from "../src/connection";
import { freezeBaseline, measureOutcome } from "../src/outcome-metrics";
import type { ProviderScope } from "../src/provider-targets";
import { tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Outcome tests require isolated PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const actor = {
  id,
  name: "Outcome",
  email: id + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};

afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([api.close(), db.close()]);
});

test("21B and 21C compare four publication weeks against frozen controls, preserving prior results across supplier changes", async () => {
  await api.db.insert(authSchema.user).values(actor);
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    "stage21",
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  const { workspaceId, projectId, promptIds, url } = JSON.parse(
    result.stdout.toString(),
  ) as ProviderScope & { promptIds: string[]; url: string };
  const scope = { workspaceId, projectId };
  const { scoped } = tenant(api, actor);
  const target = {
    promptIds,
    url,
    newPage: false,
    publication: "2026-01-30T12:00:00.000Z",
    timeZone: "Asia/Kolkata",
  };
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
      services: ["search", "analytics"],
      scopes: ["webmasters.readonly", "analytics.readonly"],
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 3600000),
    },
    ["search", "analytics"],
  );
  const property = {
    siteUrl: "https://reports.invalid/",
    name: "Reports",
    timeZone: "UTC",
  };
  const search = await store.link(grant, {
    ...property,
    service: "search",
    id: property.siteUrl,
    streamId: null,
    timeZone: "America/Los_Angeles",
  });
  const ga = await store.link(grant, {
    ...property,
    service: "analytics",
    id: "123",
    streamId: "456",
  });
  await db`update property_links set synced_at=now(),date_from='2026-01-02',date_to='2026-02-27' where project_id=${projectId}`;
  await db`update sync_cursors set status='ready' where project_id=${projectId}`;
  await db`insert into search_daily select ${workspaceId},${projectId},${search},'2026-01-30'::date+i,'totals','','','',true,case when i<0 then 4 when i=0 then 500 else 1 end,500,3 from generate_series(-28,28)i`;
  await db`insert into analytics_daily select ${workspaceId},${projectId},${ga},'2026-01-30'::date+i,'sessions','/','google','',true,3,0,0,0 from generate_series(-28,28)i`;
  const asOf = "2026-02-28T12:00:00.000Z";
  const baseline = await scoped(workspaceId, projectId, "read", (tx) =>
    freezeBaseline(tx, scope, target),
  );
  expect(baseline.questions.filter((q) => q.day === "2026-01-29")).toHaveLength(
    104,
  );
  const measure = (at: string) =>
    scoped(workspaceId, projectId, "read", (tx) =>
      measureOutcome(tx, scope, baseline, at),
    );
  const partial = await measure("2026-02-02T12:00:00.000Z");
  expect(partial.status).toBe("insufficient");
  expect(partial.after.answers).toBe(104);
  expect(partial.after.clicks).toBeNull();
  const final = await measure(asOf);
  expect(final).toMatchObject({
    status: "improved",
    before: {
      mentions: 52,
      answers: 416,
      controlMentions: 20,
      controlAnswers: 200,
      pageCitations: 52,
      siteCitations: 52,
      clicks: 108,
      sessions: 81,
    },
    after: {
      mentions: 104,
      answers: 416,
      controlMentions: 30,
      controlAnswers: 200,
      pageCitations: 104,
      siteCitations: 104,
      clicks: 27,
      sessions: 81,
    },
    changePoints: 12.5,
    controlPoints: 5,
    netPoints: 7.5,
    matchedQuestions: 8,
  });
  expect(final.interval?.[0]).toBeGreaterThan(0);
  const newPage = await scoped(workspaceId, projectId, "read", (tx) =>
    freezeBaseline(tx, scope, { ...target, newPage: true, url: url + "/new" }),
  );
  expect(newPage.period).toMatchObject({
    pageCitations: null,
    siteCitations: 52,
    answers: 416,
  });
  await db`update search_daily set published=false where link_id=${search} and date in ('2026-01-15','2026-02-05')`;
  await db`update checks set input=jsonb_set(input,'{route,supplier}','"google"') where project_id=${projectId} and created_at>='2026-02-13T12:00Z'`;
  const broken = await measure(asOf);
  expect(broken.status).toBe("invalid");
  expect(broken.reasons.join(" ")).toContain("supplier");
  expect(broken.changePoints).toBeNull();
  expect(broken.after.clicks).toBeNull();
  expect(broken.before.clicks).toBe(108);
  expect(final.changePoints).toBe(12.5);
}, 60000);
