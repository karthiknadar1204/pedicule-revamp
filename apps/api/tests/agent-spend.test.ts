import { afterAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig } from "@repo/config";
import {
  assessmentModel,
  type CurrentUser,
  type QuoteInput,
} from "@repo/contracts";
import {
  agentStore,
  libraryService,
  openDatabase,
  siteService,
  spendingService,
  workspaceService,
} from "@repo/db";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth";
import { projectCredential } from "./byok-fixture";
import { authRoutes } from "../src/auth-routes";

const config = readDatabaseConfig(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname))
  throw new Error("Agent spending tests require local PostgreSQL");

const database = openDatabase(config);
const origin = "https://app.example.org";
const resource = origin + "/api/v1";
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
const vault = randomBytes(32).toString("base64");
const app = createApp("agent-spend-test", database).route(
  "/",
  authRoutes(auth, database, vault),
);
const users: string[] = [];

afterAll(async () => {
  try {
    for (const id of users) await accounts.deleteUser(id);
  } finally {
    await database.close();
  }
});

async function signIn(name: string) {
  const owner = await accounts.saveUser(
    accounts.createUser({ name, emailVerified: true }),
  );
  users.push(owner.id);
  const headers = await accounts.getAuthHeaders({ userId: owner.id });
  headers.set("Origin", origin);
  headers.set("Content-Type", "application/json");
  return { owner, headers };
}

async function setup(owner: CurrentUser) {
  const service = workspaceService(database, owner);
  const { id: workspaceId } = await service.createWorkspace("Agent checks");
  const { id: projectId } = await service.createProject(
    workspaceId,
    "Accounts",
  );
  const targetUrl = "https://" + projectId + ".invalid/";
  const site = siteService(database, owner, workspaceId, projectId);
  await site.add({ url: targetUrl });
  await site.save({
    company: "Accounts",
    market: "India",
    language: "en",
    timeZone: "UTC",
    products: ["Desk"],
    exclusions: [],
    subdomains: [],
    description: "",
    reviewed: true,
  });
  const library = libraryService(database, owner, workspaceId, projectId);
  const buyer = await library.saveLabel("buyers", null, {
    name: "Founders",
    evidence: "",
  });
  const topic = await library.saveLabel("topics", null, {
    name: "Accounting",
    evidence: "",
  });
  const question = {
    text: "How do I track expenses?",
    productId: (await library.products())[0]!.id,
    buyerId: buyer.id,
    topicId: topic.id,
    market: "India",
    language: "en",
    journey: "decision",
    intent: "Purchase",
    constraints: "",
    targetUrl,
    source: "manual",
    track: "monitoring",
    evidence: "",
  } as const;
  const { id, revision } = await library.create(question);
  await library.review({ items: [{ id, revision }], status: "approved" });
  const set = await library.freeze();
  const plan: QuoteInput = {
    setId: set.id,
    targetIds: ["nano"],
    markets: ["India"],
    language: "en",
    repeats: 1,
    inputTokens: 4096,
    outputTokens: 512,
    retries: 0,
    judgment: false,
    rendering: false,
    funding: "customer",
    connectionId: await projectCredential(
      database,
      owner,
      workspaceId,
      projectId,
      vault,
      undefined,
      "openai",
    ),
  };
  const store = agentStore(database);
  const redirectUri = "http://127.0.0.1:47155/callback";
  const { id: clientId } = await store.register("Test agent", [redirectUri]);
  async function grant(scopes: string[]) {
    const request = await store.request({
      clientId,
      resource,
      redirectUri,
      challenge: randomBytes(32).toString("base64url"),
      state: randomUUID(),
      scopes,
    });
    const { redirect } = await store.decide(owner, request, {
      workspaceId,
      projectId,
      scopes,
    });
    const code = new URL(redirect).searchParams.get("code")!;
    const row = await store.exchange("code", code, clientId, resource);
    const token = randomBytes(32).toString("base64url");
    expect(
      await store.rotate(
        row!,
        "code",
        token,
        randomUUID(),
        scopes,
        new Date(Date.now() + 600_000),
      ),
    ).toBe(true);
    return (operation: string, input: object) =>
      app.request(resource + "/agent/" + operation, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(input),
      });
  }
  return {
    workspaceId,
    projectId,
    plan,
    question,
    grant,
    spending: spendingService(database, owner, workspaceId, projectId, vault),
  };
}

test("prompt access creates one draft without approving it or enabling checks", async () => {
  const { owner } = await signIn("Author");
  const { grant, question } = await setup(owner);
  const author = await grant(["read", "prompts"]);
  const draft = { ...question, text: "What can automate expense reports?" };
  const created = await author("create_prompt", draft);
  expect(created.status).toBe(200);
  expect(await created.json()).toMatchObject({
    status: "draft",
    text: draft.text,
  });
  expect((await author("create_prompt", draft)).status).toBe(409);
  expect(
    await (await author("list_prompts", { status: "draft" })).json(),
  ).toMatchObject({ total: 1, rows: [{ text: draft.text }] });
  expect((await author("get_check_options", {})).status).toBe(403);
  expect((await author("start_check", {})).status).toBe(403);
}, 30_000);

async function expiredQuote(
  actor: string,
  workspace: string,
  project: string,
  quote: string,
) {
  const client = await database.db.$client.connect();
  try {
    await client.query("begin");
    await client.query(
      "select set_config('pedicule.actor',$1,true),set_config('pedicule.workspace',$2,true),set_config('pedicule.project',$3,true)",
      [actor, workspace, project],
    );
    const { rows } = await client.query<{ id: string }>(
      `insert into spend_quotes(workspace_id,project_id,set_id,creator_id,data,created_at,expires_at)
       select workspace_id,project_id,set_id,creator_id,data,now()-interval '11 minutes',now()-interval '1 minute'
       from spend_quotes where id=$1 returning id`,
      [quote],
    );
    await client.query("commit");
    return rows[0]!.id;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

test("a checks grant uses the connected project key directly and deduplicates concurrent starts", async () => {
  const { owner } = await signIn("Owner");
  const { workspaceId, projectId, plan, grant, spending } = await setup(owner);
  const read = await grant(["read"]);
  const agent = await grant(["read", "checks"]);
  expect((await agent("get_check_options", {})).status).toBe(200);
  const quoted = await agent("create_quote", { ...plan, funding: undefined });
  expect(quoted.ok).toBe(true);
  const quote = (await quoted.json()) as {
    id: string;
    setVersion: number;
    cost: { total: number };
  };
  const input = {
    quoteId: quote.id,
    setVersion: quote.setVersion,
    requestKey: randomUUID(),
  };
  const previewQuote = await agent("get_quote", { id: quote.id });
  expect(await previewQuote.json()).toMatchObject({
    id: quote.id,
    cost: quote.cost,
  });
  expect(quote).not.toHaveProperty("connectionMask");
  expect((await read("start_check", input)).status).toBe(403);
  const expired = await expiredQuote(
    owner.id,
    workspaceId,
    projectId,
    quote.id,
  );
  const unavailable = await agent("start_check", {
    ...input,
    quoteId: expired,
    requestKey: randomUUID(),
  });
  expect(unavailable.status).toBe(409);
  expect(await unavailable.json()).toMatchObject({ code: "QUOTE_EXPIRED" });

  for (const invalid of [
    { funding: "trial" },
    { funding: "managed" },
    { connectionId: undefined },
  ]) {
    expect((await agent("create_quote", { ...plan, ...invalid })).status).toBe(
      400,
    );
  }
  expect((await spending.get()).holds).toHaveLength(0);

  const [first, replay] = await Promise.all([
    agent("start_check", input),
    agent("start_check", input),
  ]);
  expect(first.ok).toBe(true);
  expect(replay.ok).toBe(true);
  const result = (await first.json()) as { id: string };
  expect(await replay.json()).toEqual(result);
  expect(await (await agent("list_runs", {})).json()).toMatchObject({
    total: 1,
    rows: [{ id: result.id, status: "queued" }],
  });
  const { holds } = await spending.get();
  expect(holds).toHaveLength(1);
  expect(holds[0]).toMatchObject({
    quoteId: quote.id,
    requestKey: input.requestKey,
    status: "reserved",
    amountMicros: quote.cost.total,
  });
}, 30_000);

test("a checks grant starts a grouped comparison without exposing project key details", async () => {
  const { owner } = await signIn("Grouped");
  const { workspaceId, projectId, plan, grant } = await setup(owner);
  const claude = await projectCredential(
    database,
    owner,
    workspaceId,
    projectId,
    vault,
    undefined,
    "anthropic",
  );
  const agent = await grant(["read", "checks"]);
  const estimate = await agent("create_quote", {
    ...plan,
    targetIds: ["nano", "claude"],
    targetConnections: { claude },
  });
  expect(estimate.ok).toBe(true);
  const quote = (await estimate.json()) as { id: string; setVersion: number };
  expect(quote).toMatchObject({
    eligible: 2,
    planned: 2,
    plan: { targetConnections: { claude } },
  });
  expect(quote).not.toHaveProperty("targetConnections");
  expect(quote).not.toHaveProperty("connectionMask");
  const check = await agent("start_check", {
    quoteId: quote.id,
    setVersion: quote.setVersion,
    requestKey: randomUUID(),
  });
  expect(check.ok).toBe(true);
  expect(await (await agent("list_runs", {})).json()).toMatchObject({
    total: 2,
  });
});

test("project model assignments require verified keys from the same project and cannot enable platform funding", async () => {
  const { owner, headers } = await signIn("Settings");
  const outsider = await signIn("Outsider");
  const { workspaceId, projectId, plan } = await setup(owner);
  const sibling = await workspaceService(database, owner).createProject(
    workspaceId,
    "Sibling",
  );
  const projects = resource + "/workspaces/" + workspaceId + "/projects/";
  const root = projects + projectId;
  const models = root + "/models";
  const primary = { connectionId: plan.connectionId, model: assessmentModel };
  const roles = { onboarding: { primary }, assessment: { primary } };
  const update = {
    method: "PATCH",
    headers,
    body: JSON.stringify({ version: 0, roles }),
  };
  expect((await app.request(models)).status).toBe(401);
  expect(
    (await app.request(models, { headers: outsider.headers })).status,
  ).toBe(404);
  expect(
    (await app.request(models, { ...update, headers: outsider.headers }))
      .status,
  ).toBe(404);
  expect(
    (await app.request(projects + sibling.id + "/models", update)).status,
  ).toBe(409);
  const saved = await app.request(models, update);
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ version: 1, roles });
  expect((await app.request(models, update)).status).toBe(409);
  expect(await (await app.request(models, { headers })).json()).toEqual({
    version: 1,
    roles,
  });
  expect((await app.request(root + "/budgets", { headers })).status).toBe(404);
  expect((await app.request(root + "/budgets", update)).status).toBe(404);
  for (const funding of ["trial", "managed"]) {
    const response = await app.request(root + "/quotes", {
      method: "POST",
      headers,
      body: JSON.stringify({ ...plan, funding }),
    });
    expect(response.status).toBe(400);
  }
}, 30_000);

test("keyword grants expose provider evidence and exact ranking windows only within the selected market", async () => {
  const { owner } = await signIn("Researcher");
  const { workspaceId, projectId, grant } = await setup(owner);
  const domain = projectId + ".invalid";
  const connection = await projectCredential(
    database,
    owner,
    workspaceId,
    projectId,
    vault,
    undefined,
    "dataforseo",
  );
  const read = await grant(["read"]);
  const checks = await grant(["read", "checks"]);
  const researcher = await grant(["read", "keywords"]);
  const access = { country: "IN", language: "en" };
  const terms = ["income reports", "claims", "invoices"];
  const tracked = { keywords: terms.map((keyword) => ({ keyword })) };
  expect((await checks("track_keywords", tracked)).status).toBe(403);
  expect((await researcher("get_check_options", {})).status).toBe(403);
  expect(
    await (await researcher("track_keywords", tracked)).json(),
  ).toMatchObject({ ...access, tracked: terms, scheduleEnabled: false });
  expect((await researcher("get_rankings", { country: "IN" })).status).toBe(
    400,
  );
  const client = await database.db.$client.connect();
  const ids: string[] = [];
  try {
    await client.query("begin");
    await client.query(
      "select set_config('pedicule.actor',$1,true),set_config('pedicule.workspace',$2,true),set_config('pedicule.project',$3,true)",
      [owner.id, workspaceId, projectId],
    );
    async function record(
      operation: string,
      keyword: string,
      age: number,
      data: object,
    ) {
      const id = randomUUID();
      const input = {
        ...access,
        domain,
        tag: id,
        keywords: [keyword],
        depth: 100,
        limit: 100,
        sweep: operation === "rank",
        operation,
      };
      const response = {
        id: randomUUID(),
        code: 20000,
        costMicros: 250,
        status: "complete",
        ...data,
      };
      await client.query(
        `insert into keyword_tasks (workspace_id,project_id,id,requester_id,connection_id,version,fingerprint,input,source,status,response,settled_at)
        values ($1,$2,$3,$4,$5,1,$6,$7,'manual','complete',$8,now()-$9::int*interval '1 day')`,
        [
          workspaceId,
          projectId,
          id,
          owner.id,
          connection,
          randomUUID(),
          input,
          response,
          age,
        ],
      );
      return id;
    }
    const position = (position: number) => ({
      position,
      domain,
      url: "https://" + domain + "/income",
      title: "Report",
      publishedAt: null,
    });
    await record("rank", terms[0]!, 14, { results: [position(32)] });
    await record("rank", terms[0]!, 1, { results: [position(10)] });
    await record("rank", terms[1]!, 1, { results: [] });
    const metric = {
      keyword: terms[0],
      volume: 500,
      difficulty: null,
      cpc: 0.35,
      detectedLanguage: "en",
      otherLanguage: false,
    };
    ids.push(
      await record("suggestions", "income", 1, {
        metrics: [metric, { ...metric, keyword: "overview", volume: 0 }],
      }),
    );
    ids.push(
      await record("suggestions", "reports", 1, {
        metrics: [
          { ...metric, volume: 700, difficulty: 0 },
          { ...metric, keyword: "inventar", detectedLanguage: "de" },
        ],
      }),
    );
    ids.push(
      await record("live", "claims", 1, {
        results: [position(1), position(2)],
      }),
    );
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
  const request = { ...access, receiptIds: ids, limit: 1 };
  const result = await (await read("get_keyword_results", request)).json();
  expect(result).toMatchObject({
    ...access,
    ideas: [{ keyword: "income reports", volume: 700, kd: 0, cpc: 0.35 }],
    receipts: [
      { id: ids[0], costMicros: 250 },
      { id: ids[1], costMicros: 250 },
      { id: ids[2], results: [{ position: 1 }] },
    ],
  });
  expect(JSON.stringify(result)).not.toContain(connection);
  expect(
    (await read("get_keyword_results", { ...request, country: "GB" })).status,
  ).toBe(404);
  const short = await (
    await read("get_rankings", { days: 7, keyword: "income reports" })
  ).json();
  expect(short).toMatchObject({
    rows: [
      {
        checked: true,
        current_position: 10,
        window_start_position: 10,
        change: 0,
      },
    ],
  });
  const history = await (await read("get_rankings", {})).json();
  expect(history).toMatchObject({
    rows: [
      {
        keyword: "income reports",
        checked: true,
        current_position: 10,
        window_start_position: 32,
        change: 22,
      },
      { keyword: "claims", checked: true, current_position: null },
      { keyword: "invoices", checked: false, current_position: null },
    ],
  });
  expect(
    await (
      await read("get_rankings", { country: "GB", language: "en" })
    ).json(),
  ).toMatchObject({ rows: [] });
});
