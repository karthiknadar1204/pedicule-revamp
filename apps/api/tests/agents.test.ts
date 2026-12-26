import { afterAll, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readDatabaseConfig } from "@repo/config";
import {
  articleService,
  inventoryService,
  contentService,
  openDatabase,
  reportService,
  siteService,
  workspaceService,
} from "@repo/db";
import {
  inventory,
  profile,
  url as studio,
} from "../../../packages/db/tests/inventory-fixture";
import { localDatabase } from "./workflow-recovery/local";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth";
import { authRoutes } from "../src/auth-routes";

const config = readDatabaseConfig(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname))
  throw new Error("Agent tests require local PostgreSQL");
const database = openDatabase(config);
const origin = "https://app.example.org";
const rest = origin + "/api/v1";
const mcp = origin + "/api/mcp";
const oauth = origin + "/api/oauth";
const consent = rest + "/agents/consent";
const redirect = "http://127.0.0.1:42715/callback";
const auth = createAuth(
  {
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: randomUUID(),
    GOOGLE_CLIENT_ID: "integration.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: randomUUID(),
  },
  database,
);
const vault = randomBytes(32).toString("base64");
const app = createApp("agent-test", database).route(
  "/",
  authRoutes(auth, database, vault),
);
const { test: accounts } = await betterAuth({
  ...auth.options,
  plugins: [testUtils()],
}).$context;
const owner = await accounts.saveUser(
  accounts.createUser({ emailVerified: true }),
);
afterAll(async () => {
  try {
    await accounts.deleteUser(owner.id);
  } finally {
    await database.close();
  }
});

function register(uri: string) {
  return app.request(oauth + "/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Agent test",
      redirect_uris: [uri],
      token_endpoint_auth_method: "none",
    }),
  });
}

function form(path: string, params: Record<string, string>) {
  return app.request(oauth + path, {
    method: "POST",
    body: new URLSearchParams(params),
  });
}

type Token = { access_token: string; refresh_token: string; scope: string };
const bearer = (token: Token) => ({
  Authorization: "Bearer " + token.access_token,
});

async function cli(
  url: URL,
  token: Token,
  operation: string,
  args: Record<string, unknown>,
) {
  const command = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      import.meta.dir + "/../../cli/src/index.ts",
      operation,
      "--json",
      JSON.stringify(args),
    ],
    {
      env: {
        PEDICULE_URL: url.origin,
        PEDICULE_TOKEN: token.access_token,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [status, result] = await Promise.all([
    command.exited,
    new Response(command.stdout).text(),
  ]);
  expect(status).toBe(0);
  return JSON.parse(result);
}

test("discover both resources, require an audience-bound bearer and reject off-device redirects", async () => {
  for (const resource of [mcp, rest]) {
    const path =
      origin +
      "/.well-known/oauth-protected-resource" +
      new URL(resource).pathname;
    const challenge = await app.request(
      resource === mcp ? mcp : rest + "/agent",
    );
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get("WWW-Authenticate")).toContain(path);
    expect(await (await app.request(path)).json()).toMatchObject({
      resource,
      authorization_servers: [origin],
    });
  }
  expect(
    await (
      await app.request(origin + "/.well-known/oauth-authorization-server")
    ).json(),
  ).toMatchObject({
    registration_endpoint: oauth + "/register",
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [
      "read",
      "prompts",
      "checks",
      "keywords",
      "research",
      "suggestions",
      "writer",
      "editorial",
    ],
  });
  expect((await register("http://example.org:42715/callback")).status).toBe(
    400,
  );
});

async function authorize(workspaceId: string, projectId: string) {
  const headers = await accounts.getAuthHeaders({ userId: owner.id });
  headers.set("Origin", origin);
  headers.set("Content-Type", "application/json");
  const registered = await register(redirect);
  expect(registered.status).toBe(201);
  const { client_id } = (await registered.json()) as { client_id: string };

  async function connect(resource: string, requested: string) {
    const accepted = [
      "keywords",
      "research",
      "suggestions",
      "writer",
      "editorial",
    ].includes(requested)
      ? ["read", requested]
      : ["read"];
    const state = randomUUID();
    const verifier = randomBytes(32).toString("base64url");
    const params = new URLSearchParams({
      client_id,
      resource,
      state,
      redirect_uri: redirect,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      scope: "read " + requested,
    });
    const response = await app.request(oauth + "/authorize?" + params);
    expect(response.status).toBe(302);
    const request = new URL(response.headers.get("Location")!).searchParams.get(
      "request",
    );
    const view = consent + "?request=" + request;
    expect((await app.request(view)).status).toBe(401);
    expect(await (await app.request(view, { headers })).json()).toMatchObject({
      kind: "access",
      clientName: "Agent test",
      resource,
      scopes: ["read", requested],
      redirectUri: redirect,
    });
    const decide = (scopes: string[]) =>
      app.request(consent, {
        method: "POST",
        headers,
        body: JSON.stringify({
          request,
          workspaceId,
          projectId,
          scopes,
          allow: true,
        }),
      });
    expect((await decide(["read", "checks"])).status).toBe(400);
    const result = await decide(accepted);
    expect(result.status).toBe(200);
    expect((await decide(["read"])).status).toBe(404);
    const callback = new URL(
      ((await result.json()) as { redirect: string }).redirect,
    );
    expect(callback.origin + callback.pathname).toBe(redirect);
    expect(callback.searchParams.get("state")).toBe(state);
    const exchange = {
      grant_type: "authorization_code",
      client_id,
      resource,
      redirect_uri: redirect,
      code: callback.searchParams.get("code")!,
      code_verifier: verifier,
    };
    expect(
      (
        await form("/token", {
          ...exchange,
          code_verifier: randomBytes(32).toString("base64url"),
        })
      ).status,
    ).toBe(400);
    const issued = await form("/token", exchange);
    expect(issued.status).toBe(200);
    expect((await form("/token", exchange)).status).toBe(400);
    const token = (await issued.json()) as Token;
    expect(token.scope).toBe(accepted.join(" "));
    return token;
  }
  return { client_id, connect, headers };
}

test("PKCE, single-use consent, project isolation, REST and MCP parity, token rotation and revocation", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } =
    await service.createWorkspace("Agent integration");
  const project = await service.createProject(workspaceId, "Connected");
  const other = await service.createProject(workspaceId, "Other");
  const unshared = await reportService(
    database,
    owner,
    workspaceId,
    other.id,
  ).report({});
  const { client_id, connect, headers } = await authorize(
    workspaceId,
    project.id,
  );
  const apiToken = await connect(rest, "prompts");
  const mcpToken = await connect(mcp, "prompts");
  const get = (token: Token, method: string) =>
    app.request(rest + "/agent/" + method, { headers: bearer(token) });
  expect((await get(mcpToken, "get_project")).status).toBe(401);
  expect((await app.request(mcp, { headers: bearer(apiToken) })).status).toBe(
    401,
  );
  expect(
    (
      await app.request(mcp, {
        headers: { ...bearer(mcpToken), Origin: "https://foreign.example" },
      })
    ).status,
  ).toBe(403);
  expect(await (await get(apiToken, "list_projects")).json()).toEqual([
    { ...project, workspaceId },
  ]);
  expect(
    (await get(apiToken, "get_report?snapshotId=" + unshared.snapshotId))
      .status,
  ).toBe(404);
  expect(
    (await get(apiToken, "get_project?projectId=" + other.id)).status,
  ).toBe(400);
  const report = (await (await get(apiToken, "get_report")).json()) as {
    snapshotId: string;
  };
  expect(report.snapshotId).toBeTruthy();

  const message = (body: string) =>
    app.request(mcp, {
      method: "POST",
      headers: {
        ...bearer(mcpToken),
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body,
    });
  expect(
    (await message('[{"jsonrpc":"2.0","method":"tools/list","id":1}]')).status,
  ).toBe(400);
  expect((await message(" ".repeat(65537))).status).toBe(413);
  const client = new Client({ name: "Integration", version: "1.0.0" });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  const transport = new StreamableHTTPClientTransport(
    new URL("/api/mcp", server.url),
    {
      requestInit: { headers: bearer(mcpToken) },
    },
  );
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map((tool) => tool.name);
    expect(tools).toContain("get_report");
    expect(tools).toContain("get_rankings");
    expect(tools).toContain("get_research");
    expect(tools).toContain("get_content");
    expect(tools).not.toContain("propose_suggestion");
    expect(tools).not.toContain("run_research");
    expect(tools).not.toContain("track_keywords");
    expect(tools).not.toContain("suggest_keywords");
    expect(tools).not.toContain("keyword_ideas");
    expect(tools).not.toContain("check_serp");
    expect(tools).not.toContain("create_prompt");
    expect(tools).not.toContain("start_check");
    const snapshot = await client.callTool({
      name: "get_report",
      arguments: {},
    });
    const [block] = CallToolResultSchema.parse(snapshot).content;
    if (block?.type !== "text") throw new Error("Missing MCP report");
    expect(JSON.parse(block.text)).toEqual(report);
    expect(
      (await client.callTool({ name: "create_prompt", arguments: {} })).isError,
    ).toBe(true);
  } finally {
    await client.close();
    await server.stop(true);
  }

  const keywordsMcp = await connect(mcp, "keywords");
  const keywordsRest = await connect(rest, "keywords");
  const researchRest = await connect(rest, "research");
  expect((await get(keywordsRest, "run_research")).status).toBe(403);
  expect((await get(researchRest, "run_research")).status).toBe(405);
  const data = await (await get(apiToken, "get_research")).json();
  expect(data).toMatchObject({ schedule: { enabled: false }, runs: [] });
  expect((await get(apiToken, "get_research?id=" + randomUUID())).status).toBe(
    404,
  );
  const start = (args: unknown) =>
    app.request(rest + "/agent/run_research", {
      method: "POST",
      headers: { ...bearer(researchRest), "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
  const request = {
    id: randomUUID(),
    policy: "default",
    shadow: false,
    ignoreDead: false,
  };
  expect((await start(request)).status).toBe(400);
  expect(
    (await start({ ...request, confirm: true, ignoreDead: true })).status,
  ).toBe(400);
  expect((await start({ ...request, confirm: true })).status).toBe(409);
  const keywordClient = new Client({ name: "Keyword tests", version: "1.0.0" });
  const listener = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  try {
    await keywordClient.connect(
      new StreamableHTTPClientTransport(new URL("/api/mcp", listener.url), {
        requestInit: { headers: bearer(keywordsMcp) },
      }),
    );
    const { tools } = await keywordClient.listTools();
    for (const name of [
      "suggest_keywords",
      "track_keywords",
      "check_serp",
      "keyword_ideas",
    ]) {
      expect(
        tools.find((t) => t.name === name)?.annotations?.readOnlyHint,
      ).toBe(false);
      expect((await get(apiToken, name)).status).toBe(403);
      expect((await get(keywordsRest, name)).status).toBe(405);
    }
    const request = { country: "IN", language: "en" };
    const researchResult = await keywordClient.callTool({
      name: "get_research",
      arguments: {},
    });
    const researchBlock = CallToolResultSchema.parse(researchResult).content[0];
    if (researchBlock?.type !== "text") throw Error("Missing MCP research");
    expect(JSON.parse(researchBlock.text)).toEqual(data);
    expect(await cli(listener.url, researchRest, "get_research", {})).toEqual(
      data,
    );
    const tracked = await keywordClient.callTool({
      name: "track_keywords",
      arguments: {
        ...request,
        keywords: [{ keyword: "Design tools", volume: 480, kd: 0 }],
      },
    });
    expect(tracked.isError).toBe(false);
    const body = await cli(listener.url, keywordsRest, "get_rankings", request);
    expect(body).toMatchObject({
      ...request,
      rows: [
        {
          keyword: "design tools",
          checked: false,
          current_position: null,
          search_volume: null,
          keyword_difficulty: null,
          reported: { source: "agent", volume: 480, kd: 0 },
        },
      ],
    });
    const response = await keywordClient.callTool({
      name: "get_rankings",
      arguments: request,
    });
    const [block] = CallToolResultSchema.parse(response).content;
    if (block?.type !== "text") throw new Error("Missing keyword response");
    expect(JSON.parse(block.text)).toEqual(body);
    expect(
      await (await get(apiToken, "get_rankings?country=IN&language=en")).json(),
    ).toEqual(body);
    for (const [name, input] of [
      ["keyword_ideas", { seeds: ["product photography"] }],
      ["check_serp", { keyword: "product photography" }],
    ] as const) {
      const denied = await keywordClient.callTool({ name, arguments: input });
      expect(denied.isError).toBe(true);
      const [error] = CallToolResultSchema.parse(denied).content;
      if (error?.type !== "text") throw new Error("Missing permission error");
      expect(JSON.parse(error.text)).toEqual({ code: "SITE_UNVERIFIED" });
    }
  } finally {
    await keywordClient.close();
    await listener.stop(true);
  }

  const settings =
    rest +
    "/agents?" +
    new URLSearchParams({ workspaceId, projectId: project.id });
  const history = (await (await app.request(settings, { headers })).json()) as {
    activity: { operation: string; status: number }[];
  };
  expect(history.activity).toContainEqual(
    expect.objectContaining({ operation: "create_prompt", status: 403 }),
  );
  expect(history.activity).toContainEqual(
    expect.objectContaining({ operation: "get_report", status: 200 }),
  );
  for (const issued of [apiToken, mcpToken]) {
    expect(JSON.stringify(history)).not.toContain(issued.access_token);
    expect(JSON.stringify(history)).not.toContain(issued.refresh_token);
  }

  const refresh = {
    client_id,
    grant_type: "refresh_token",
    resource: rest,
    refresh_token: apiToken.refresh_token,
  };
  expect(
    (await form("/token", { ...refresh, scope: "read checks" })).status,
  ).toBe(400);
  const rotated = await form("/token", refresh);
  expect(rotated.status).toBe(200);
  const next = (await rotated.json()) as Token;
  expect(next.refresh_token).not.toEqual(refresh.refresh_token);
  expect((await get(apiToken, "get_project")).status).toBe(401);
  expect((await form("/token", refresh)).status).toBe(400);
  expect((await get(next, "get_project")).status).toBe(200);
  expect((await form("/revoke", { token: next.refresh_token })).status).toBe(
    200,
  );
  expect((await get(next, "get_project")).status).toBe(401);
  expect(
    (await form("/token", { ...refresh, refresh_token: next.refresh_token }))
      .status,
  ).toBe(400);

  const successor = await accounts.saveUser(
    accounts.createUser({ emailVerified: true }),
  );
  try {
    const member = workspaceService(database, successor);
    const invite = await service.invite(workspaceId, {
      email: successor.email,
      role: "admin",
      projectIds: [project.id],
    });
    await member.accept(invite.token);
    await service.transfer(workspaceId, successor.id);
    const status = async () =>
      (await app.request(mcp, { headers: bearer(mcpToken) })).status;
    expect(await status()).toBe(401);
    expect(
      (
        await form("/token", {
          ...refresh,
          resource: mcp,
          refresh_token: mcpToken.refresh_token,
        })
      ).status,
    ).toBe(400);
    await member.removeMember(workspaceId, owner.id);
    expect(await status()).toBe(401);
  } finally {
    await accounts.deleteUser(successor.id);
  }
}, 30_000);

test("31 · scoped proposals stay pending across REST, MCP and CLI retries", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } = await service.createWorkspace("Editorial desk");
  const { id: projectId } = await service.createProject(workspaceId, "Studio");
  const { connect } = await authorize(workspaceId, projectId);
  const read = await connect(rest, "prompts");
  const proposals = await connect(rest, "suggestions");
  const tools = await connect(mcp, "suggestions");
  const propose = async (token: Token, data: unknown) =>
    app.request(rest + "/agent/propose_suggestion", {
      method: "POST",
      headers: { ...bearer(token), "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const queue = (params: string) =>
    app.request(rest + "/agent/get_content" + params, {
      headers: bearer(read),
    });
  const topic = {
    id: randomUUID(),
    type: "guide",
    title: "How to choose colors for your logo",
    primary_keyword: "Logo color schemes",
    rationale: "Learn how contrast affects a small business logo.",
    volume: 90,
    kd: 0,
    source: "research",
    approved: true,
  };
  expect(await (await queue("")).json()).toMatchObject({
    nextId: null,
    rows: [],
  });
  expect((await queue("?projectId=" + randomUUID())).status).toBe(400);
  expect((await propose(read, topic)).status).toBe(403);
  expect(
    (
      await app.request(rest + "/agent/propose_suggestion", {
        headers: bearer(proposals),
      })
    ).status,
  ).toBe(405);
  for (const extra of [
    { source: "manual" },
    { status: "approved" },
    { position: "front" },
    { projectId: randomUUID() },
    { kd: 101 },
    { volume: 2 ** 31 },
  ])
    expect((await propose(proposals, { ...topic, ...extra })).status).toBe(400);
  const site = siteService(database, owner, workspaceId, projectId);
  const hostname = "studio-" + projectId + ".example.org";
  await site.add({ url: "https://" + hostname + "/" });
  const { domains } = await site.issue({ hostname, method: "dns" });
  expect((await propose(proposals, topic)).status).toBe(409);
  const { sql } = localDatabase();
  const client = new Client({ name: "Content tests", version: "1.0.0" });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  try {
    await sql`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where id=${domains[0]!.challenge!.id}`;
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/api/mcp", server.url), {
        requestInit: { headers: bearer(tools) },
      }),
    );
    const catalog = (await client.listTools()).tools;
    expect(
      catalog.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name),
    ).toEqual(["propose_suggestion"]);
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await client.callTool({ name, arguments: args });
      expect(response.isError).toBeFalse();
      const [block] = CallToolResultSchema.parse(response).content;
      if (block?.type !== "text") throw new Error("Missing MCP content");
      return JSON.parse(block.text);
    };
    const result = await call("propose_suggestion", topic);
    expect(result).toMatchObject({ status: "pending", duplicate: false });
    const existing = await propose(proposals, {
      ...topic,
      id: randomUUID(),
      primary_keyword: " logo  COLOR   schemes ",
    });
    expect(await existing.json()).toMatchObject({
      id: result.id,
      status: "pending",
      duplicate: true,
    });
    expect(
      await cli(server.url, proposals, "propose_suggestion", topic),
    ).toMatchObject({
      id: result.id,
      status: "pending",
    });
    const pending = await call("get_content", { status: "pending" });
    expect(pending).toMatchObject({
      rows: [
        {
          id: result.id,
          title: topic.title,
          source: "agent",
          rationale: topic.rationale,
          status: "pending",
          volume: 90,
          difficulty: 0,
        },
      ],
      total: 1,
    });
    expect(await (await queue("?status=pending")).json()).toMatchObject({
      rows: pending.rows,
      counts: pending.counts,
      activity: pending.activity,
      nextId: null,
    });
    expect(
      await (await queue("?status=pending&offset=1")).json(),
    ).toMatchObject({ rows: [], total: 1 });
    const editorial = contentService(
      database,
      owner,
      { workspaceId, projectId },
      undefined,
    );
    const accepted = await editorial.change({
      action: "approve",
      id: result.id,
    });
    expect(accepted.nextId).toBe(result.id);
    expect(await call("get_content", {})).toMatchObject({
      rows: [{ id: result.id, status: "approved" }],
      nextId: accepted.nextId,
      next: { id: result.id },
      counts: accepted.counts,
      schedule: { quota: accepted.schedule.quota, enabled: false },
    });
    await editorial.change({ action: "park", id: result.id });
    expect(await (await queue("")).json()).toMatchObject({
      rows: [],
      nextId: null,
    });
    expect(
      await call("propose_suggestion", { ...topic, id: randomUUID() }),
    ).toMatchObject({ id: result.id, status: "parked", duplicate: true });
    const add = () =>
      propose(proposals, {
        ...topic,
        id: randomUUID(),
        primary_keyword: "Brand font pairings",
        title: "Choosing type",
      }).then((r) => r.json());
    const raced = await Promise.all([add(), add()]);
    expect(raced.map((r) => r.duplicate).sort()).toEqual([false, true]);
    expect(raced[0].id).toBe(raced[1].id);
    await sql`insert into content_ideas (workspace_id,project_id,site,keyword,title,source,status)
      select ${workspaceId},${projectId},${"https://" + hostname + "/"},'typography '||i,'Title '||i,'agent','pending' from generate_series(1,499) as i`;
    expect(await add()).toMatchObject({ id: raced[0].id, duplicate: true });
    expect(
      (
        await propose(proposals, {
          ...topic,
          id: randomUUID(),
          primary_keyword: "letter spacing",
        })
      ).status,
    ).toBe(429);
    const [charges] =
      await sql`select exists(select from keyword_tasks where project_id=${projectId}) or exists(select from model_executions where project_id=${projectId}) as started`;
    expect(charges.started).toBeFalse();
  } finally {
    await client.close();
    await server.stop(true);
    await sql.close();
  }
}, 30_000);

test("33 · article and delegated task data require the writer grant in REST, CLI and MCP", async () => {
  const service = workspaceService(database, owner);
  const { id: workspaceId } = await service.createWorkspace("Article access");
  const { id: projectId } = await service.createProject(workspaceId, "Edition");
  const { connect } = await authorize(workspaceId, projectId);
  const limited = await connect(rest, "suggestions");
  const writer = await connect(rest, "writer");
  const tools = await connect(mcp, "writer");
  const get = (token: Token, method: string) =>
    app.request(rest + "/agent/" + method, { headers: bearer(token) });
  const post = (token: Token, data: unknown) =>
    app.request(rest + "/agent/submit_writer_task", {
      method: "POST",
      headers: { ...bearer(token), "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const names = [
    "get_articles",
    "get_article",
    "get_writer_tasks",
    "submit_article",
    "submit_writer_task",
  ];
  for (const name of names) expect((await get(limited, name)).status).toBe(403);
  const missing = randomUUID();
  expect((await post(limited, { id: missing, text: "draft" })).status).toBe(
    403,
  );
  expect((await get(writer, "submit_writer_task")).status).toBe(405);
  expect((await post(writer, { id: missing, text: "  " })).status).toBe(400);
  expect(
    (await post(writer, { id: missing, text: "draft", projectId })).status,
  ).toBe(400);
  expect(
    (await get(writer, "get_writer_tasks?projectId=" + projectId)).status,
  ).toBe(400);
  expect((await get(writer, "get_article?id=" + missing)).status).toBe(404);
  expect(await (await get(writer, "get_writer_tasks")).json()).toEqual([]);
  const client = new Client({ name: "Writer integration", version: "1.0.0" });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/api/mcp", server.url), {
        requestInit: { headers: bearer(tools) },
      }),
    );
    const catalog = (await client.listTools()).tools;
    expect(
      catalog.filter((t) => names.includes(t.name)).map((t) => t.name),
    ).toEqual(names);
    expect(
      catalog.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name),
    ).toEqual(["submit_article", "submit_writer_task"]);
    const articles = await cli(server.url, writer, "get_articles", {});
    expect(articles).toEqual({ rows: [], offset: 0, total: 0 });
    const [response] = CallToolResultSchema.parse(
      await client.callTool({ name: "get_articles", arguments: {} }),
    ).content;
    if (response?.type !== "text") throw new Error("Missing article response");
    expect(JSON.parse(response.text)).toEqual(articles);
    const answer = { id: missing, text: "À".repeat(40000) };
    const stale = CallToolResultSchema.parse(
      await client.callTool({ name: "submit_writer_task", arguments: answer }),
    );
    expect(stale.isError).toBeTrue();
    expect(stale.content[0]).toMatchObject({
      type: "text",
      text: JSON.stringify({ code: "CONTENT_CHANGED" }),
    });
    const submission = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        import.meta.dir + "/../../cli/src/index.ts",
        "submit_writer_task",
        "--json",
        "-",
      ],
      {
        env: {
          PEDICULE_URL: server.url.origin,
          PEDICULE_TOKEN: writer.access_token,
        },
        stdin: new Blob([JSON.stringify(answer)]),
        stderr: "pipe",
      },
    );
    expect(await new Response(submission.stderr).text()).toContain(
      "HTTP 409 CONTENT_CHANGED",
    );
    expect(await submission.exited).toBe(1);
  } finally {
    await client.close();
    await server.stop(true);
  }
}, 30_000);

test("33 · standalone article validation reports corrections before creating a run or paying for research", async () => {
  const workspace = workspaceService(database, owner);
  const { id: workspaceId } = await workspace.createWorkspace("Manuscripts");
  const { id: projectId } = await workspace.createProject(
    workspaceId,
    "Studio",
  );
  const scope = { workspaceId, projectId };
  const { connect } = await authorize(workspaceId, projectId);
  const writer = await connect(rest, "writer");
  const { sql } = localDatabase();
  const site = siteService(database, owner, workspaceId, projectId);
  const { hostname } = new URL(studio);
  await site.add({ url: studio });
  await site.issue({ method: "dns", hostname });
  const article = {
    title: "Choosing language courses",
    slug: "language-courses",
    primary_keyword: "language courses",
    markdown: "# Choosing language courses\n\nTBD",
    confirm: true,
  };
  const submit = () =>
    app.request(rest + "/agent/submit_article", {
      method: "POST",
      headers: { ...bearer(writer), "Content-Type": "application/json" },
      body: JSON.stringify(article),
    });
  try {
    await sql`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where project_id=${projectId}`;
    await inventoryService(database, owner, scope).edit(null, profile);
    await sql`update site_inventories set snapshot=${JSON.stringify(inventory())}::jsonb where project_id=${projectId}`;
    await sql`insert into content_ideas(workspace_id,project_id,site,keyword,title,source,status) values (${workspaceId},${projectId},${studio},${article.primary_keyword},${article.title},'agent','approved')`;
    expect((await submit()).status).toBe(409);
    await articleService(database, owner, scope, vault).change({
      action: "settings",
      settings: {
        mode: "agent",
        delegate: ["writer"],
        latinSlugs: false,
        internalLinks: true,
        requireSources: true,
      },
    });
    const result = await submit();
    expect(result.status).toBe(200);
    const data = await result.json();
    expect(data).toMatchObject({
      status: "rejected",
      blocking: expect.arrayContaining([
        expect.objectContaining({ id: "no-placeholder-text" }),
        expect.objectContaining({ id: "sources-present" }),
      ]),
    });
    const [check] =
      await sql`select exists(select from article_runs where project_id=${projectId}) or exists(select from keyword_tasks where project_id=${projectId}) or exists(select from model_executions where project_id=${projectId}) as started`;
    expect(check.started).toBeFalse();
  } finally {
    await sql.close();
  }
}, 30000);

test("34 · editorial decisions require explicit consent and share a version across REST, CLI and MCP", async () => {
  const workspace = workspaceService(database, owner);
  const { id: workspaceId } =
    await workspace.createWorkspace("Editorial access");
  const { id: projectId } = await workspace.createProject(
    workspaceId,
    "Drafts",
  );
  const { connect } = await authorize(workspaceId, projectId);
  const writer = await connect(rest, "writer");
  const reviewer = await connect(rest, "editorial");
  const mcpGrant = await connect(mcp, "editorial");
  const site = siteService(database, owner, workspaceId, projectId);
  await site.add({ url: studio });
  const seed = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      import.meta.dir + "/../../../packages/db/tests/content-data.ts",
      workspaceId,
      projectId,
      "editorial",
      owner.id,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const rows = await new Response(seed.stdout).text();
  expect(await seed.exited).toBe(0);
  const [first, second] = JSON.parse(rows);
  const post = (grant: Token, change: unknown) =>
    app.request(rest + "/agent/review_article", {
      method: "POST",
      headers: { ...bearer(grant), "Content-Type": "application/json" },
      body: JSON.stringify({ change }),
    });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  const client = new Client({
    name: "Editorial integration",
    version: "1.0.0",
  });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/api/mcp", server.url), {
        requestInit: { headers: bearer(mcpGrant) },
      }),
    );
    const list = await cli(server.url, reviewer, "get_reviews", {});
    expect(list).toMatchObject({ total: 2 });
    const article = (await cli(server.url, reviewer, "get_review", {
      id: first.id,
    })) as { updatedAt: string };
    const approval = {
      id: first.id,
      action: "approve",
      updatedAt: article.updatedAt,
    };
    expect((await post(writer, approval)).status).toBe(403);
    const result = CallToolResultSchema.parse(
      await client.callTool({
        name: "review_article",
        arguments: { change: approval },
      }),
    );
    expect(result.isError).not.toBeTrue();
    expect(
      await cli(server.url, reviewer, "get_review", { id: first.id }),
    ).toMatchObject({ review: "approved" });
    expect((await post(reviewer, approval)).status).toBe(409);
    const blocked = (await cli(server.url, reviewer, "get_review", {
      id: second.id,
    })) as { updatedAt: string };
    const identity = { id: second.id, updatedAt: blocked.updatedAt };
    expect(
      (await post(reviewer, { ...identity, action: "approve" })).status,
    ).toBe(409);
    expect(
      (await post(reviewer, { ...identity, action: "discard" })).status,
    ).toBe(200);
    expect(await cli(server.url, reviewer, "get_reviews", {})).toMatchObject({
      total: 0,
    });
    expect(
      await cli(server.url, reviewer, "set_editorial_preferences", {
        review: true,
        author: { name: "Ava Chen", url: "https://example.org/about" },
        houseRules: "Use the terminology in our support guides.",
      }),
    ).toMatchObject({
      review: true,
      author: { name: "Ava Chen", url: "https://example.org/about" },
      houseRules: "Use the terminology in our support guides.",
    });
    expect(
      (
        await app.request(rest + "/agent/review_article", {
          headers: bearer(reviewer),
        })
      ).status,
    ).toBe(405);
  } finally {
    await client.close();
    await server.stop(true);
  }
}, 30000);
