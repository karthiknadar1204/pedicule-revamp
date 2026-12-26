import { afterAll, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { readDatabaseConfig } from "@repo/config";
import { setupRepositoryOption } from "@repo/contracts";
import { openDatabase } from "@repo/db";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { Hono } from "hono";
import { createAuth } from "../src/auth";
import type { Identity } from "../src/google-routes";
import { setupGithub } from "../src/setup-github";

const config = readDatabaseConfig(process.env);
const redis = process.env.REDIS_URL;
if (
  !redis ||
  ![redis, config.DATABASE_URL].every((raw) =>
    ["localhost", "127.0.0.1"].includes(new URL(raw).hostname),
  )
)
  throw new Error("GitHub tests require local PostgreSQL and Redis");

const database = openDatabase(config);
const origin = "https://" + randomUUID() + ".example.org";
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
const owner = await accounts.saveUser(
  accounts.createUser({ emailVerified: true }),
);
const headers = await accounts.getAuthHeaders({ userId: owner.id });
const session = (await auth.api.getSession({ headers }))!.session.id;
const workspace = randomUUID(),
  project = randomUUID();
const site = { workspaceId: workspace, projectId: project };
const github = setupGithub(origin, {
  REDIS_URL: redis,
  GITHUB_APP_ID: "123",
  GITHUB_APP_PRIVATE_KEY_BASE64: randomUUID(),
  GITHUB_APP_SLUG: "integration",
  GITHUB_APP_CLIENT_ID: randomUUID(),
  GITHUB_APP_CLIENT_SECRET: randomUUID(),
});
const api = new Hono<{ Variables: Identity }>()
  .use(async (c, next) => {
    const current = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!current) return c.body(null, 401);
    c.set("actor", current.user);
    c.set("sessionId", current.session.id);
    return next();
  })
  .route("/api/v1", github.routes);
afterAll(async () => {
  github.close();
  try {
    await accounts.deleteUser(owner.id);
  } finally {
    await database.close();
  }
});

async function begin(install: boolean) {
  const target = new URL(
    await github.begin(session, workspace, project, install),
  );
  expect(target.origin).toBe("https://github.com");
  return target.searchParams.get("state")!;
}
function callback(path: string, state: string, values: Record<string, string>) {
  return (
    origin +
    "/api/v1/github/" +
    path +
    "?" +
    new URLSearchParams({ state, ...values })
  );
}

test("installation handoff requires its original session, rotates the verifier and never accepts an installation id as OAuth proof", async () => {
  const state = await begin(true);
  const link = callback("installed", state, { installation_id: "456" });
  const foreign = await accounts.getAuthHeaders({ userId: owner.id });
  expect((await api.request(link)).status).toBe(401);
  const denied = await api.request(link, { headers: foreign });
  expect(denied.headers.get("location")).toBe(origin + "/start?github=error");
  const results = await Promise.all([
    api.request(link, { headers }),
    api.request(link, { headers }),
  ]);
  const targets = results.map((r) => new URL(r.headers.get("location")!));
  expect(targets.filter((u) => u.origin === origin)).toHaveLength(1);
  const oauth = targets.find((u) => u.origin === "https://github.com")!;
  expect(oauth.pathname).toBe("/login/oauth/authorize");
  expect(oauth.searchParams.get("redirect_uri")).toBe(
    origin + "/api/v1/github/callback",
  );
  expect(oauth.searchParams.get("code_challenge_method")).toBe("S256");
  expect(oauth.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
  const rotated = oauth.searchParams.get("state")!;
  expect(rotated).not.toBe(state);
  const result = await api.request(
    callback("callback", rotated, { error: "access_denied" }),
    { headers },
  );
  expect(result.headers.get("location")).toBe(
    origin +
      "/start?workspace=" +
      workspace +
      "&project=" +
      project +
      "&step=github&github=error",
  );
  expect(result.headers.get("referrer-policy")).toBe("no-referrer");
  expect(await github.choices(session, owner.id, site, null)).toEqual({
    login: null,
    options: [],
  });
  await expect(
    github.select(session, owner.id, site, null, {
      installationId: 456,
      repositoryId: 123,
      fullName: "someone/repo",
    }),
  ).rejects.toMatchObject({ code: "GITHUB_ACCESS" });
});

test("pending organization approval stays resumable and cannot authorize a different project", async () => {
  const link = callback("installed", await begin(true), {
    setup_action: "request",
    workspace: randomUUID(),
    project: randomUUID(),
  });
  const result = await api.request(link, { headers });
  expect(result.headers.get("location")).toBe(
    origin +
      "/start?workspace=" +
      workspace +
      "&project=" +
      project +
      "&step=github&github=pending",
  );
  const replay = await api.request(link, { headers });
  expect(replay.headers.get("location")).toBe(origin + "/start?github=error");
  const wrong = callback("installed", await begin(false), {
    installation_id: "456",
  });
  const rejected = await api.request(wrong, { headers });
  expect(rejected.headers.get("location")).toEndWith("github=error");
});

test("a forged repository path and unconfigured GitHub credentials cannot start a connection", async () => {
  const input = { installationId: 1, repositoryId: 2 };
  for (const fullName of ["a/..", "a/b/..", "a/b?x=1", "a/%2f", "a/b#fragment"])
    expect(
      setupRepositoryOption.safeParse({ ...input, fullName }).success,
    ).toBe(false);
  const disabled = setupGithub(origin, {});
  expect(disabled.configured).toBe(false);
  await expect(
    disabled.begin(session, workspace, project, false),
  ).rejects.toMatchObject({ code: "GITHUB_UNAVAILABLE" });
});

async function redirect(url: string) {
  const response = await api.request(url, { headers });
  expect(response.status).toBe(303);
  return new URL(response.headers.get("location")!);
}

test("simultaneous projects rotate their own authorization states and ignore caller-supplied destinations", async () => {
  const targets = [
    site,
    { workspaceId: workspace, projectId: randomUUID() },
    { workspaceId: randomUUID(), projectId: randomUUID() },
  ];
  const tokens = await Promise.all(
    targets.map(async ({ workspaceId, projectId }) => {
      const jump = new URL(
        await github.begin(session, workspaceId, projectId, true),
      );
      return jump.searchParams.get("state")!;
    }),
  );
  expect(new Set(tokens).size).toBe(targets.length);
  for (const i of [2, 0, 1]) {
    const target = targets[i]!;
    const other = targets[(i + 1) % targets.length]!;
    const url = callback(i === 0 ? "installed" : "callback", tokens[i]!, {
      setup_action: i === 1 ? "install" : "update",
      installation_id: String(10 + i),
      workspace: other.workspaceId,
      project: other.projectId,
      code: randomUUID(),
    });
    const authUrl = await redirect(url);
    expect(authUrl.origin).toBe("https://github.com");
    expect(authUrl.searchParams.has("installation_id")).toBe(false);
    const rotated = authUrl.searchParams.get("state")!;
    expect(tokens).not.toContain(rotated);
    const cancel = callback("callback", rotated, {
      error: "access_denied",
      workspace: other.workspaceId,
      project: other.projectId,
    });
    const back = await redirect(cancel);
    expect(back.searchParams.get("project")).toBe(target.projectId);
    expect(back.searchParams.get("workspace")).toBe(target.workspaceId);
    expect(back.searchParams.get("github")).toBe("error");
    for (const replay of [url, cancel]) {
      expect((await redirect(replay)).href).toBe(
        origin + "/start?github=error",
      );
    }
    expect(await github.choices(session, owner.id, target, null)).toEqual({
      login: null,
      options: [],
    });
  }
});

test("stateless installation and settings returns require explicit project choice and a single-use application proof flow", async () => {
  const foreign = (await auth.api.getSession({
    headers: await accounts.getAuthHeaders({ userId: owner.id }),
  }))!.session.id;
  for (const [endpoint, action, notice] of [
    ["callback", "install", "install"],
    ["installed", "update", "updated"],
  ] as const) {
    const params = new URLSearchParams({
      setup_action: action,
      installation_id: "123456",
      workspace,
      project,
      code: randomUUID(),
    });
    const choose = await redirect(
      origin + "/api/v1/github/" + endpoint + "?" + params,
    );
    expect(choose.origin).toBe(origin);
    expect(choose.pathname).toBe("/start");
    expect(choose.searchParams.get("github")).toBe(notice);
    expect(choose.searchParams.get("new")).toBe("1");
    expect([...choose.searchParams.keys()].sort()).toEqual([
      "github",
      "handoff",
      "new",
    ]);
    const ticket = choose.searchParams.get("handoff")!;
    expect(ticket).toMatch(/^[\w-]{43}$/);
    await expect(
      github.begin(foreign, workspace, project, false, ticket),
    ).rejects.toMatchObject({ code: "GITHUB_ACCESS" });
    await expect(
      github.begin(session, workspace, project, true, ticket),
    ).rejects.toMatchObject({ code: "GITHUB_ACCESS" });
    const chosen = randomUUID();
    const result = new URL(
      await github.begin(session, workspace, chosen, false, ticket),
    );
    expect(result.pathname).toBe("/login/oauth/authorize");
    expect(result.searchParams.get("code_challenge_method")).toBe("S256");
    expect(result.searchParams.get("redirect_uri")).toBe(
      origin + "/api/v1/github/callback",
    );
    expect(result.searchParams.get("state")).not.toBe(ticket);
    await expect(
      github.begin(session, workspace, project, false, ticket),
    ).rejects.toMatchObject({ code: "GITHUB_ACCESS" });
    const cancel = await redirect(
      callback("callback", result.searchParams.get("state")!, {
        error: "access_denied",
      }),
    );
    expect(cancel.searchParams.get("project")).toBe(chosen);
    expect(
      await github.choices(
        session,
        owner.id,
        { workspaceId: workspace, projectId: chosen },
        null,
      ),
    ).toEqual({ login: null, options: [] });
  }
  const request = await redirect(
    origin + "/api/v1/github/installed?setup_action=request",
  );
  expect(request.href).toBe(origin + "/start?new=1&github=pending");
});

test("ambiguous, expired and malformed returns cannot create a handoff, and state expiry is enforced by Redis", async () => {
  const response = origin + "/start?github=error";
  const direct =
    origin + "/api/v1/github/installed?setup_action=update&installation_id=";
  for (const id of [
    "-1",
    "0",
    "1e3",
    "1.0",
    "001",
    "999999999999999999999",
    "1&state=",
    "1&installation_id=2",
    "1&setup_action=install",
    "1&state=invalid",
  ]) {
    expect((await redirect(direct + id)).href).toBe(response);
  }
  const state = await begin(true);
  const cache = new Bun.RedisClient(redis!);
  try {
    const digest = (value: string) =>
      createHash("sha256").update(value).digest("base64url");
    const key =
      "pedicule:github-setup:" +
      digest(origin + ":123") +
      ":state:" +
      digest(JSON.stringify([session, state]));
    const lifetime = Number(await cache.send("TTL", [key]));
    expect(lifetime).toBeGreaterThan(0);
    expect(lifetime).toBeLessThanOrEqual(600);
    await cache.send("EXPIRE", [key, "0"]);
    expect((await redirect(direct + "456&state=" + state)).href).toBe(response);
  } finally {
    cache.close();
  }
});

test("disconnect and newer connection attempts cancel earlier callbacks without affecting another project", async () => {
  const response = origin + "/start?github=error";
  const stale = await begin(true);
  const current = await begin(true);
  const otherProject = randomUUID();
  const third = new URL(
    await github.begin(session, workspace, otherProject, true),
  ).searchParams.get("state")!;
  const link = (state: string) =>
    callback("installed", state, {
      installation_id: "431",
      setup_action: "install",
    });
  expect((await redirect(link(stale))).href).toBe(response);
  const fresh = await redirect(link(current));
  const proof = fresh.searchParams.get("state")!;
  await github.clear(session, owner.id, site);
  expect(
    (await redirect(callback("callback", proof, { error: "access_denied" })))
      .href,
  ).toBe(response);
  const unaffected = await redirect(link(third));
  expect(unaffected.origin).toBe("https://github.com");
  const final = await redirect(
    callback("callback", unaffected.searchParams.get("state")!, {
      error: "access_denied",
    }),
  );
  expect(final.searchParams.get("project")).toBe(otherProject);
});
