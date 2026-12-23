import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import {
  extractMentions,
  extractSources,
  MENTION_RULE,
  type GoogleReportKind,
  type GoogleRow,
  type GoogleTokens,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import {
  authSchema,
  googleReport,
  googleRunner,
  googleService,
  openDatabase,
  reportService,
} from "../src";
import {
  answers,
  checks,
  challenges,
  observations,
  syncCursors,
} from "../src/schema";
import { required } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const workerConfig = readWorkerDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [
  config.DATABASE_URL,
  workerConfig.DATABASE_URL,
  DATABASE_URL_UNPOOLED,
]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Google fixtures require isolated PostgreSQL");
}
const actorId = required(process.argv[2]);
const workspaceId = required(process.argv[3]);
const projectId = required(process.argv[4]);
const api = openDatabase(config);
const owner = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const worker = openDatabase(workerConfig);
const key = randomBytes(32).toString("base64");
const runner = googleRunner(worker, key);
const citationDate = process.argv[5];
const from = citationDate
  ? new Date(Date.parse(citationDate) - 86400000).toISOString().slice(0, 10)
  : "2026-01-02";
const to = citationDate ?? "2026-01-04";
const siteUrl = "https://reports.invalid/";
const page = siteUrl + "accounting";

async function repeatCitation() {
  const [template] = await owner.db
    .select({ check: checks, observation: observations, answer: answers })
    .from(checks)
    .innerJoin(observations, eq(observations.checkId, checks.id))
    .innerJoin(answers, eq(answers.checkId, checks.id))
    .where(
      and(
        eq(checks.ownerId, actorId),
        eq(checks.projectId, projectId),
        eq(checks.workspaceId, workspaceId),
        eq(
          checks.createdAt,
          new Date((citationDate ?? "2026-01-03") + "T12:00:00Z"),
        ),
      ),
    );
  const { check, observation, answer } = required(template);
  assert.equal(answer.data.citations[0]?.url, page);
  const analysis = JSON.stringify({
    mentions: extractMentions(answer.data.text, check.input.entities),
    ...extractSources(answer.data, required(check.capture)),
  });
  await owner.db.transaction(async (tx) => {
    for (let ordinal = 4; ordinal < 8; ordinal++) {
      const checkId = randomUUID(),
        answerId = randomUUID(),
        repeat = ordinal + 1;
      const createdAt = new Date(check.createdAt.getTime() + ordinal * 60000);
      await tx.insert(checks).values({
        ...check,
        id: checkId,
        comparisonId: checkId,
        requestKey: randomUUID(),
        ordinal,
        createdAt,
        finishedAt: createdAt,
        input: { ...check.input, repeat, attemptId: randomUUID() },
      });
      await tx
        .insert(observations)
        .values({ ...observation, id: randomUUID(), checkId, repeat });
      await tx.insert(answers).values({
        ...answer,
        id: answerId,
        checkId,
        data: { ...answer.data, observedAt: createdAt.toISOString() },
      });
      await tx.execute(
        sql`select pedicule.save_analysis(id,${analysis}::jsonb,${MENTION_RULE}) from analysis_versions where answer_id=${answerId} and revision=1`,
      );
    }
  });
}

function row(fields: Partial<GoogleRow>): GoogleRow {
  return {
    date: from,
    key: "",
    source: "",
    clicks: 0,
    impressions: 0,
    position: null,
    sessions: 0,
    keyEvents: 0,
    signups: 0,
    purchases: 0,
    ...fields,
  };
}

async function publish(
  id: string,
  report: GoogleReportKind,
  rows: GoogleRow[],
  next: number | null,
) {
  const job = required(await runner.claim(id));
  assert.equal(job.request.report, report);
  assert.equal(job.request.from, from);
  assert.equal(job.request.to, to);
  assert.equal(
    await runner.complete(job, { rows, next, limited: false }),
    true,
  );
  return job.request.offset;
}

try {
  const [actor] = await owner.db
    .select()
    .from(authSchema.user)
    .where(eq(authSchema.user.id, actorId));
  const user = required(actor);
  const store = googleService(api, user, workspaceId, projectId, key);
  await store.requireManager();
  if (citationDate)
    await owner.db.insert(challenges).values({
      workspaceId,
      projectId,
      hostname: "reports.invalid",
      method: "dns",
      value: randomUUID(),
      verifiedAt: new Date(),
    });
  await repeatCitation();
  const { snapshotId } = await reportService(
    api,
    user,
    workspaceId,
    projectId,
  ).report({ from, to, timeZone: "UTC" });
  const traffic = () =>
    googleReport(api, user, workspaceId, projectId, { snapshotId, from, to });
  const tokens: GoogleTokens = {
    subject: randomUUID(),
    email: "reports@example.org",
    services: ["search", "analytics"],
    scopes: ["webmasters.readonly", "analytics.readonly"],
    accessToken: randomUUID(),
    refreshToken: randomUUID(),
    expiresAt: new Date(Date.now() + 3600000),
  };
  const grantId = await store.connect(tokens, tokens.services);
  const searchId = await store.link(grantId, {
    service: "search",
    id: "sc-domain:reports.invalid",
    name: "reports.invalid",
    siteUrl,
    timeZone: "America/Los_Angeles",
    streamId: null,
  });
  const analyticsId = await store.link(grantId, {
    service: "analytics",
    id: "456",
    name: "Accounting",
    siteUrl,
    timeZone: "UTC",
    streamId: "789",
  });
  const window = async (id: string, report: GoogleReportKind) => {
    await owner.db
      .update(syncCursors)
      .set({ from, to, report })
      .where(eq(syncCursors.linkId, id));
  };
  await window(searchId, "totals");
  await window(analyticsId, "sessions");
  await publish(
    searchId,
    "totals",
    [row({ clicks: 15, impressions: 150, position: 4.5 })],
    null,
  );
  await publish(
    searchId,
    "pages",
    [row({ key: page, clicks: 6, impressions: 60, position: 3 })],
    1,
  );
  const interrupted = required(await runner.claim(searchId));
  assert.equal(await runner.fail(interrupted, "retry"), true);
  assert.equal((await traffic()).search, null);
  await store.requestSync(searchId);
  const offset = await publish(
    searchId,
    "pages",
    [
      row({
        date: to,
        key: page + "/?private=omit",
        clicks: 6,
        impressions: 60,
        position: 6,
      }),
      row({ key: siteUrl, clicks: 3, impressions: 30, position: 4.5 }),
    ],
    null,
  );
  assert.equal(offset, 1);
  await publish(
    searchId,
    "queries",
    [
      row({
        key: "accounting software",
        clicks: 6,
        impressions: 60,
        position: 4,
      }),
      row({ key: "budget tools", clicks: 2, impressions: 20, position: 5 }),
    ],
    null,
  );
  await publish(
    searchId,
    "pairs",
    [
      row({
        key: "accounting software",
        source: page + "?private=omit",
        country: "usa",
        device: "DESKTOP",
        clicks: 4,
        impressions: 40,
        position: 3,
      }),
      row({
        key: "accounting software",
        source: page,
        country: "ind",
        device: "MOBILE",
        clicks: 2,
        impressions: 20,
        position: 6,
      }),
      row({
        key: "budget tools",
        source: siteUrl,
        country: "ind",
        device: "DESKTOP",
        clicks: 2,
        impressions: 20,
        position: 5,
      }),
    ],
    null,
  );
  const referral = {
    key: "/accounting?private=omit",
    source: "chatgpt.com?private=omit",
  };
  const organic = { key: "/accounting", source: "google" };
  await publish(
    analyticsId,
    "sessions",
    [
      row({ ...referral, sessions: 5, keyEvents: 2 }),
      row({ ...organic, sessions: 3, keyEvents: 1 }),
    ],
    null,
  );
  await publish(
    analyticsId,
    "events",
    [row({ ...referral, signups: 1 }), row({ ...organic, purchases: 1 })],
    null,
  );
  const data = await traffic();
  const analytics = { sessions: 8, keyEvents: 3, signups: 1, purchases: 1 };
  assert.deepEqual(data.analytics, analytics);
  assert.deepEqual(data.search, {
    clicks: 15,
    impressions: 150,
    ctr: 0.1,
    position: 4.5,
  });
  assert.deepEqual(
    data.queries.map((q) => [q.query, q.clicks, q.impressions]),
    [
      ["accounting software", 6, 60],
      ["budget tools", 2, 20],
    ],
  );
  assert.deepEqual(data.sources, [
    {
      source: "chatgpt.com",
      sessions: 5,
      keyEvents: 2,
      signups: 1,
      purchases: 0,
    },
    {
      source: organic.source,
      sessions: 3,
      keyEvents: 1,
      signups: 0,
      purchases: 1,
    },
  ]);
  assert.deepEqual(
    data.pages.find((p) => p.page === page),
    {
      page,
      citations: 5,
      assistants: ["GPT-5.4 nano + web"],
      clicks: 12,
      impressions: 120,
      ctr: 0.1,
      position: 4.5,
      ...analytics,
    },
  );
  assert.equal(data.pages.find((p) => p.page === siteUrl)?.sessions, null);
  assert.equal(data.truncated, false);
  assert.ok(!JSON.stringify(data).includes("private=omit"));
  console.log(
    JSON.stringify({ snapshotId, from, to, grantId, searchId, analyticsId }),
  );
} finally {
  await Promise.all([api.close(), owner.close(), worker.close()]);
}
