import { afterAll, expect, test } from "bun:test";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import { readDatabaseConfig } from "@repo/config";
import { setupRepository } from "@repo/contracts";
import {
  openDatabase,
  pendingSetups,
  siteService,
  setupService,
  workspaceService,
} from "@repo/db";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth";
import { githubWebhook } from "../src/setup-github-webhook";

const config = readDatabaseConfig(process.env);
const redis = process.env.REDIS_URL;
if (
  !redis ||
  ![config.DATABASE_URL, redis].every((raw) =>
    ["localhost", "127.0.0.1"].includes(new URL(raw).hostname),
  )
)
  throw new Error("GitHub webhook tests require local PostgreSQL and Redis");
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
const account = workspaceService(database, owner);
const id = () => randomInt(1, 2 ** 40);
const secret = randomUUID();
const appId = id();
const env = {
  GITHUB_APP_ID: String(appId),
  GITHUB_APP_WEBHOOK_SECRET: secret,
  REDIS_URL: redis,
};
const path = "/api/webhooks/github";
const hooks = githubWebhook(database, env, undefined);
const app = createApp("github-events", database).route(path, hooks);
afterAll(async () => {
  hooks.close();
  try {
    await accounts.deleteUser(owner.id);
  } finally {
    await database.close();
  }
});

async function site(installationId: number) {
  const workspaceId = (await account.createWorkspace("Press")).id;
  const projectId = (await account.createProject(workspaceId, "Studio")).id;
  const url = "https://" + randomUUID() + ".example.org/";
  await siteService(database, owner, workspaceId, projectId).add({ url });
  const store = setupService(database, owner, { workspaceId, projectId });
  const repo = setupRepository.parse({
    ownerId: owner.id,
    login: "publisher",
    githubUserId: id(),
    installationId,
    repositoryId: id(),
    fullName: "publisher/" + projectId,
    branch: "main",
    sha: "f".repeat(40),
    canPublish: true,
  });
  await store.repository(repo);
  return {
    repo,
    store,
    read: async () => (await store.current()).setup,
    projectId,
  };
}

function signed(event: string, body: string, delivery: string) {
  return {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": event,
      "X-GitHub-Delivery": delivery,
      "X-Hub-Signature-256":
        "sha256=" + createHmac("sha256", secret).update(body).digest("hex"),
    },
  };
}

test("only signed lifecycle events for the configured App can invalidate access; unrelated events are acknowledged", async () => {
  const installation = { id: id(), app_id: appId };
  const initial = await site(installation.id);
  const payload = { action: "deleted", installation };
  const body = JSON.stringify(payload);
  const topic = "installation";
  const request = signed(topic, body, randomUUID());
  const unavailable = githubWebhook(database, {}, undefined);
  expect((await unavailable.request("/", request)).status).toBe(503);
  expect((await app.request(path, { method: "POST", body })).status).toBe(401);
  expect(
    (await app.request(path, { ...request, body: body + " " })).status,
  ).toBe(401);
  expect((await app.request(path, signed(topic, body, ""))).status).toBe(400);
  expect(
    (await app.request(path, signed(topic, "{", randomUUID()))).status,
  ).toBe(400);
  const wrongApp = JSON.stringify({
    ...payload,
    installation: { ...installation, app_id: appId + 1 },
  });
  expect(
    (await app.request(path, signed(topic, wrongApp, randomUUID()))).status,
  ).toBe(403);
  for (const event of ["ping", "push", "installation_repositories"]) {
    expect(
      (await app.request(path, signed(event, body, randomUUID()))).status,
    ).toBe(204);
  }
  const disconnected = openDatabase(config);
  await disconnected.close();
  const failed = githubWebhook(disconnected, env, undefined);
  const offline = createApp("closed-postgres", disconnected).route(
    path,
    failed,
  );
  try {
    const responses = await Promise.all([
      offline.request(path, request),
      offline.request(path, request),
    ]);
    for (const response of responses)
      expect(response.status).toBeGreaterThanOrEqual(500);
  } finally {
    failed.close();
  }
  expect((await initial.read()).repository).toEqual(initial.repo);
  expect((await app.request(path, request)).status).toBe(204);
  expect((await initial.read()).reconnect).toBe(initial.repo.fullName);
  expect((await initial.read()).repository).toBeUndefined();
});

test("one repository removal retains only the reconnect name and replay after a confirmed reconnect cannot clear it again", async () => {
  const installation = { id: id(), app_id: appId };
  const a = await site(installation.id),
    b = await site(installation.id),
    other = await site(id());
  const delivery = randomUUID();
  const event = "installation_repositories";
  const body = JSON.stringify({
    action: "removed",
    installation,
    repositories_removed: [
      { id: a.repo.repositoryId, full_name: "publisher/old-name" },
      { id: id(), full_name: b.repo.fullName },
      { id: other.repo.repositoryId, full_name: other.repo.fullName },
    ],
  });
  const request = signed(event, body, delivery);
  const results = await Promise.all([
    app.request(path, request),
    app.request(path, request),
  ]);
  expect(results.map((r) => r.status)).toEqual([204, 204]);
  expect((await a.read()).repository).toBeUndefined();
  expect((await a.read()).reconnect).toBe(a.repo.fullName);
  expect((await b.read()).repository).toEqual(b.repo);
  expect((await other.read()).repository).toEqual(other.repo);
  await a.store.repository(a.repo);
  expect((await app.request(path, request)).status).toBe(204);
  expect((await a.read()).repository).toEqual(a.repo);
  expect((await a.read()).reconnect).toBeUndefined();
  expect(
    (await app.request(path, signed(event, body, randomUUID()))).status,
  ).toBe(204);
  expect((await a.read()).repository).toBeUndefined();
  const byName = JSON.stringify({
    action: "removed",
    installation,
    repositories_removed: [{ full_name: b.repo.fullName.toUpperCase() }],
  });
  expect(
    (await app.request(path, signed(event, byName, delivery))).status,
  ).toBe(409);
  expect((await b.read()).repository).toEqual(b.repo);
  expect(
    (await app.request(path, signed(event, byName, randomUUID()))).status,
  ).toBe(204);
  expect((await b.read()).reconnect).toBe(b.repo.fullName);
});

test("added repositories recheck mismatches only, and suspension cancels pending reviews without an implicit reconnect", async () => {
  const installation = { id: id(), app_id: appId };
  const current = await site(installation.id);
  const healthy = await site(installation.id);
  const legacy = await site(installation.id);
  for (const project of [current, healthy]) {
    const mismatch = project === current;
    await project.store.githubEvent(
      installation.id,
      { action: "initial", removed: [] },
      project.repo,
    );
    await project.store.bind(project.repo, {
      expected: project.repo,
      completed: {
        job: (await project.read()).githubJob!,
        review: {
          verdict: mismatch ? "mismatch" : "match",
          named: 8,
          found: mismatch ? 0 : 8,
          matches: mismatch ? 0 : 1,
          previous: null,
        },
      },
    });
  }
  const checked = await healthy.read();
  const unchecked = await legacy.read();
  expect(checked.repositoryReview?.verdict).toBe("match");
  expect(checked.githubJob).toBeUndefined();
  expect((await current.read()).repositoryReview?.verdict).toBe("mismatch");
  const event = "installation_repositories";
  const body = JSON.stringify({
    action: "added",
    installation,
    repositories_added: [{ id: id(), full_name: "publisher/new" }],
  });
  const delivery = randomUUID();
  expect((await app.request(path, signed(event, body, delivery))).status).toBe(
    204,
  );
  const first = await current.read();
  expect(first.githubJob).toBeString();
  expect(first.repository).toEqual(current.repo);
  expect(
    (await pendingSetups(database)).find(
      (p) => p.review && p.projectId === current.projectId,
    )?.review,
  ).toBe(first.githubJob!);
  for (const retry of [delivery, randomUUID()]) {
    expect((await app.request(path, signed(event, body, retry))).status).toBe(
      204,
    );
    expect((await current.read()).githubJob).toBe(first.githubJob);
    expect(await healthy.read()).toEqual(checked);
    expect(await legacy.read()).toEqual(unchecked);
  }
  for (const action of ["suspend", "unsuspend"]) {
    const change = signed(
      "installation",
      JSON.stringify({ installation, action }),
      randomUUID(),
    );
    expect((await app.request(path, change)).status).toBe(204);
    const saved = await current.read();
    expect(saved.githubJob).toBeUndefined();
    expect(saved.repository).toBeUndefined();
    expect(saved.reconnect).toBe(current.repo.fullName);
  }
});
