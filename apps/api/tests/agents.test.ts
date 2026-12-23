import { afterAll, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readDatabaseConfig } from "@repo/config";
import { openDatabase, reportService, workspaceService } from "@repo/db";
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
const app = createApp("agent-test", database).route(
  "/",
  authRoutes(auth, database),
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
    scopes_supported: ["read", "prompts", "checks", "drafts"],
  });
  expect((await register("http://example.org:42715/callback")).status).toBe(
    400,
  );
});

test("PKCE, single-use consent, project isolation, REST and MCP parity, token rotation and revocation", async () => {
  const headers = await accounts.getAuthHeaders({ userId: owner.id });
  headers.set("Origin", origin);
  headers.set("Content-Type", "application/json");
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
  const registered = await register(redirect);
  expect(registered.status).toBe(201);
  const { client_id } = (await registered.json()) as { client_id: string };

  async function connect(resource: string, requested: "prompts" | "drafts") {
    const scopes = requested === "drafts" ? ["read", "drafts"] : ["read"];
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
          projectId: project.id,
          scopes,
          allow: true,
        }),
      });
    expect((await decide(["read", "checks"])).status).toBe(400);
    if (requested !== "drafts")
      expect((await decide(["read", "drafts"])).status).toBe(400);
    const result = await decide(scopes);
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
    expect(token.scope).toBe(scopes.join(" "));
    return token;
  }
  const apiToken = await connect(rest, "prompts");
  const mcpToken = await connect(mcp, "prompts");
  const writer = await connect(rest, "drafts");
  const get = (token: Token, method: string) =>
    app.request(rest + "/agent/" + method, { headers: bearer(token) });
  expect((await get(mcpToken, "get_project")).status).toBe(401);
  expect((await get(apiToken, "get_writing_task")).status).toBe(403);
  expect((await get(apiToken, "submit_article_draft")).status).toBe(403);
  expect((await get(writer, "submit_article_draft")).status).toBe(405);
  expect(
    (await get(writer, "get_writing_task?projectId=" + other.id)).status,
  ).toBe(400);
  expect((await get(writer, "start_check")).status).toBe(403);
  expect((await get(writer, "create_prompt")).status).toBe(403);
  expect((await form("/revoke", { token: writer.refresh_token })).status).toBe(
    200,
  );
  expect((await get(writer, "get_writing_task")).status).toBe(401);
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
  const queue = await (await get(apiToken, "get_content_queue")).json();
  expect(queue).toEqual({ offset: 0, total: 0, rows: [] });
  expect(
    (await get(apiToken, "get_content_queue?projectId=" + other.id)).status,
  ).toBe(400);
  expect((await get(apiToken, "get_content_brief?id=invalid")).status).toBe(
    400,
  );
  const missingBrief = randomUUID();
  expect(
    (await get(apiToken, "get_content_brief?id=" + missingBrief)).status,
  ).toBe(404);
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
    const listing = await client.listTools();
    const tools = listing.tools.map((tool) => tool.name);
    for (const name of ["get_content_queue", "get_content_brief"]) {
      expect(listing.tools.find((tool) => tool.name === name)).toMatchObject({
        annotations: { readOnlyHint: true },
      });
    }
    const exported = await client.callTool({
      name: "get_content_queue",
      arguments: {},
    });
    expect(exported.content).toEqual([
      { type: "text", text: JSON.stringify(queue) },
    ]);
    const absent = await client.callTool({
      name: "get_content_brief",
      arguments: { id: missingBrief },
    });
    expect(absent.isError).toBe(true);
    expect(absent.content).toEqual([
      { type: "text", text: JSON.stringify({ code: "NOT_FOUND" }) },
    ]);
    expect(tools).toContain("get_report");
    expect(tools).not.toContain("create_prompt");
    expect(tools).not.toContain("start_check");
    expect(tools).not.toContain("get_writing_task");
    expect(tools).not.toContain("submit_article_draft");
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
    (await form("/token", { ...refresh, scope: "read drafts" })).status,
  ).toBe(400);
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
  expect((await get(next, "get_content_queue")).status).toBe(401);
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
