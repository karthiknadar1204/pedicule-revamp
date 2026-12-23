import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig } from "@repo/config";
import {
  insightService,
  openDatabase,
  slackReviewValue,
  slackService,
  workspaceService,
} from "@repo/db";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth";
import { authRoutes } from "../src/auth-routes";
import { slackInteractions } from "../src/slack-routes";

const config = readDatabaseConfig(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname))
  throw new Error("Slack integration tests require local PostgreSQL");
const database = openDatabase(config);
const origin = "https://app.example.org";
const auth = createAuth(
  {
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: randomUUID(),
    GOOGLE_CLIENT_ID: "integration.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: randomUUID(),
  },
  database,
);
const { test: accounts } = await betterAuth({
  ...auth.options,
  plugins: [testUtils()],
}).$context;
const key = randomBytes(32).toString("base64");
const slack = {
  clientId: "123.456",
  clientSecret: randomUUID(),
  signingSecret: randomUUID(),
};
const hook = "/api/webhooks/slack";
const consent = "/api/integrations/slack";
const app = createApp("slack-test", database)
  .route("/", authRoutes(auth, database, key, [], null, slack))
  .route(hook, slackInteractions(database, slack, key));
const owner = accounts.createUser({ emailVerified: true });
const reviewer = accounts.createUser({ emailVerified: true });
const org = workspaceService(database, owner);
let workspaceId: string;
let projectId: string;
beforeAll(async () => {
  await accounts.saveUser(owner);
  await accounts.saveUser(reviewer);
  workspaceId = (await org.createWorkspace("Reports")).id;
  projectId = (await org.createProject(workspaceId, "Slack")).id;
  const { token } = await org.invite(workspaceId, {
    email: reviewer.email,
    role: "editor",
    projectIds: [projectId],
  });
  await workspaceService(database, reviewer).accept(token);
});
afterAll(async () => {
  await accounts.deleteUser(owner.id);
  await accounts.deleteUser(reviewer.id);
  await database.close();
});

test("OAuth binds the installation to an authorized project, session and state", async () => {
  const start = (cookie: string) =>
    app.request(consent + "/authorize", {
      method: "POST",
      headers: { cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId, projectId }),
    });
  const cookies = async (userId: string) =>
    (await accounts.getAuthHeaders({ userId })).get("cookie")!;
  expect((await start("")).status).toBe(401);
  expect((await start(await cookies(reviewer.id))).status).toBe(403);
  const session = await cookies(owner.id);
  const begin = await start(session);
  expect(begin.status).toBe(200);
  const url = new URL(((await begin.json()) as { url: string }).url);
  expect(url.origin + url.pathname).toBe(
    "https://slack.com/oauth/v2/authorize",
  );
  expect(url.searchParams.get("redirect_uri")).toBe(
    origin + consent + "/callback",
  );
  expect(url.searchParams.get("scope")).toBe(
    "chat:write,users:read,users:read.email",
  );
  const state = url.searchParams.get("state")!;
  const intent = begin.headers.get("set-cookie")!.split(";")[0]!;
  const callback = (state: string, cookie: string) =>
    app.request(consent + "/callback?error=access_denied&state=" + state, {
      headers: { cookie: cookie + "; " + intent },
    });
  expect((await callback(randomUUID(), session)).status).toBe(400);
  expect((await callback(state, await cookies(owner.id))).status).toBe(400);
  const response = await callback(state, session);
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(
    origin +
      "/reports?workspace=" +
      workspaceId +
      "&project=" +
      projectId +
      "&tab=preferences&slack=denied",
  );
});

async function proposal() {
  await insightService(database, owner, workspaceId, projectId).refresh();
  const client = await database.db.$client.connect();
  try {
    await client.query("begin");
    await client.query(
      "select set_config('pedicule.actor',$1,true),set_config('pedicule.workspace',$2,true),set_config('pedicule.project',$3,true)",
      [owner.id, workspaceId, projectId],
    );
    const result = await client.query<{ id: string; installation: string }>(
      `
      insert into proposals(workspace_id,project_id,key,pass_id,evidence_pass_id,digest,position,data)
      select workspace_id,project_id,'quality',id,id,'quality',1,$1::jsonb from detection_passes
      where analyzed_at is not null order by analyzed_at desc limit 1
      returning id,(select id from slack_installations) as installation
    `,
      [
        JSON.stringify({
          title: "Review missing traffic",
          level: "review",
          destination: null,
          priority: 1,
          reasons: [],
        }),
      ],
    );
    await client.query("commit");
    return result.rows[0]!;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

test("22C only a fresh Slack action from the current reviewer updates one matching revision", async () => {
  const scope = { workspaceId, projectId };
  const service = slackService(database, owner, scope, key);
  const team = "T01";
  const user = "U01";
  await service.connect(team, "Example", randomUUID());
  const seeded = await proposal();
  const card = {
    ...scope,
    installationId: seeded.installation,
    proposalId: seeded.id,
    revision: 1,
    userId: reviewer.id,
    email: reviewer.email,
    expires: Date.now() + 60000,
  };
  const seal = (fields: Partial<typeof card>) =>
    slackReviewValue({ ...card, ...fields }, team, user, key);
  const value = seal({});
  const now = Math.floor(Date.now() / 1000);
  const action = { team, user, value, action: "dismiss_insight", time: now };
  async function click(changes: Partial<typeof action>, extra = "") {
    const click = { ...action, ...changes };
    const body = new URLSearchParams({
      payload: JSON.stringify({
        type: "block_actions",
        team: { id: click.team },
        user: { id: click.user },
        actions: [{ action_id: click.action, value: click.value }],
      }),
    }).toString();
    const signature = createHmac("sha256", slack.signingSecret)
      .update("v0:" + click.time + ":" + body)
      .digest("hex");
    const response = await app.request(hook, {
      method: "POST",
      body: body + extra,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Slack-Request-Timestamp": String(click.time),
        "X-Slack-Signature": "v0=" + signature,
      },
    });
    return response.status;
  }
  expect(await click({}, " ")).toBe(401);
  expect(await click({ time: now - 301 })).toBe(401);
  expect(await click({ time: now + 400 })).toBe(401);
  for (const action of ["publish", "spend", "accept"])
    expect(await click({ action })).toBe(400);
  expect(await click({ user: "U02" })).toBe(200);
  expect(await click({ team: "T02" })).toBe(200);
  expect(await click({ value: seal({ revision: 2 }) })).toBe(200);
  expect(await click({ value: seal({ expires: Date.now() - 1 }) })).toBe(200);
  expect(await click({ value: seal({ email: owner.email }) })).toBe(200);
  expect(await click({ value: seal({ installationId: randomUUID() }) })).toBe(
    200,
  );
  await org.updateMember(workspaceId, reviewer.id, {
    role: "viewer",
    projectIds: [projectId],
  });
  expect(await click({})).toBe(200);
  await org.updateMember(workspaceId, reviewer.id, {
    role: "editor",
    projectIds: [projectId],
  });
  const insights = insightService(database, owner, workspaceId, projectId);
  const current = async () => (await insights.report()).proposals[0];
  expect(await current()).toMatchObject({ status: "open", revision: 1 });
  expect(await Promise.all([click({}), click({})])).toEqual([200, 200]);
  expect(await current()).toMatchObject({ status: "dismissed", revision: 2 });
  const decisions = (await org.activity(workspaceId)).filter(
    (row) => row.action === "insight.review",
  );
  expect(decisions).toHaveLength(1);
  expect(decisions[0]?.actorName).toBe(reviewer.name);
  await insights.review(seeded.id, { action: "reopen", revision: 2 });
  expect(await click({})).toBe(200);
  await service.disconnect();
  expect(await click({ value: seal({ revision: 3 }) })).toBe(200);
  expect(await current()).toMatchObject({ status: "reopened", revision: 3 });
});
