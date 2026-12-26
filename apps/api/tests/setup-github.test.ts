import { afterAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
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
const origin = "https://setup.example.org";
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
  expect(await github.choices(session, owner.id, null)).toEqual({
    login: null,
    options: [],
  });
  await expect(
    github.select(session, owner.id, null, {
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
