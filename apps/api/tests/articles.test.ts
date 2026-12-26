import { afterAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { acceptInput } from "@repo/contracts";
import {
  articleService,
  openDatabase,
  siteService,
  workspaceService,
} from "@repo/db";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth";
import { authRoutes } from "../src/auth-routes";
import { localDatabase } from "./workflow-recovery/local";

const { config, sql } = localDatabase();
const db = openDatabase(config);
const origin = "https://app.example.org";
const vault = randomBytes(32).toString("base64");
const auth = createAuth(
  {
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: randomUUID(),
    GOOGLE_CLIENT_ID: "integration.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: randomUUID(),
  },
  db,
);
const { test: accounts } = await betterAuth({
  ...auth.options,
  plugins: [testUtils()],
}).$context;
const app = createApp("article-tests", db).route(
  "/",
  authRoutes(auth, db, vault),
);
const users: string[] = [];
afterAll(async () => {
  try {
    for (const user of users) await accounts.deleteUser(user);
  } finally {
    await Promise.all([db.close(), sql.close()]);
  }
});
async function session() {
  const user = await accounts.saveUser(
    accounts.createUser({ emailVerified: true }),
  );
  users.push(user.id);
  const cookie = (await accounts.getAuthHeaders({ userId: user.id })).get(
    "cookie",
  )!;
  const request = (url: string, data?: object) =>
    app.request(url, {
      method: data ? "POST" : "GET",
      headers: { cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  return { user, request, cookie };
}

const settings = {
  mode: "agent",
  delegate: ["writer", "illustrator"],
  requireSources: true,
  internalLinks: true,
  latinSlugs: false,
};
const command = { action: "settings", settings };
async function project() {
  const owner = await session();
  const workspace = workspaceService(db, owner.user);
  const { id: workspaceId } = await workspace.createWorkspace("Editorial team");
  const { id: projectId } = await workspace.createProject(
    workspaceId,
    "Guides",
  );
  const base = origin + "/api/v1/workspaces/" + workspaceId;
  const path = base + "/projects/" + projectId + "/content/articles";
  const scope = { workspaceId, projectId };
  async function verify(id: string) {
    const site = siteService(db, owner.user, workspaceId, id);
    const hostname = "articles-" + id + ".example.org";
    const url = "https://" + hostname + "/";
    const { profile } = await site.add({ url });
    await site.save({
      ...profile,
      company: "School",
      market: "US",
      language: "en",
      reviewed: true,
    });
    const { domains } = await site.issue({ hostname, method: "dns" });
    await sql`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where id=${domains[0]!.challenge!.id}`;
    return url;
  }
  return { owner, workspace, base, path, scope, verify };
}

test("Article routes require a verified session, a verified site, valid settings, and an available workflow for new work", async () => {
  const {
    owner,
    path,
    verify,
    scope: { projectId },
  } = await project();
  expect((await app.request(path)).status).toBe(401);
  expect(
    (
      await app.request(path, {
        method: "POST",
        headers: {
          cookie: owner.cookie,
          Origin: "https://foreign.example.org",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(command),
      })
    ).status,
  ).toBe(403);
  expect((await owner.request(path, command)).status).toBe(409);
  await verify(projectId);
  const response = await owner.request(path);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toMatchObject({
    editable: true,
    articles: [],
    settings: { mode: "immediate", requireSources: true },
  });
  for (const invalid of [
    { ...command, projectId: randomUUID() },
    { action: "settings", settings: { ...settings, delegate: [] } },
    { action: "settings", settings: { ...settings, requireSources: "false" } },
    {
      action: "start",
      ideaId: randomUUID(),
      target: null,
      keyword: "manual override",
    },
  ])
    expect((await owner.request(path, invalid)).status).toBe(400);
  expect((await owner.request(path + "/bad-id")).status).toBe(404);
  expect((await owner.request(path + "/" + randomUUID())).status).toBe(404);
  for (const input of [
    { action: "start", ideaId: randomUUID(), target: null },
    { action: "resume", id: randomUUID() },
  ]) {
    const unavailable = await owner.request(path, input);
    expect(unavailable.status).toBe(409);
    expect(await unavailable.json()).toMatchObject({
      code: "WORKFLOW_UNAVAILABLE",
    });
  }
  expect((await owner.request(path, command)).status).toBe(200);
  expect(await (await owner.request(path)).json()).toMatchObject({ settings });
}, 30_000);

test("Assigned viewers can inspect writing settings only in their granted projects", async () => {
  const {
    owner,
    base,
    path,
    verify,
    workspace,
    scope: { workspaceId, projectId },
  } = await project();
  await verify(projectId);
  const viewer = await session(),
    outsider = await session();
  const { id: other } = await workspace.createProject(workspaceId, "Separate");
  const otherPath = base + "/projects/" + other + "/content/articles";
  const invite = await owner.request(base + "/invitations", {
    email: viewer.user.email,
    role: "viewer",
    projectIds: [projectId],
  });
  const ticket = acceptInput.parse(await invite.json());
  expect(
    (await viewer.request(origin + "/api/v1/invitations/accept", ticket))
      .status,
  ).toBe(200);
  expect((await outsider.request(path)).status).toBe(404);
  expect((await viewer.request(otherPath)).status).toBe(404);
  expect(await (await viewer.request(path)).json()).toMatchObject({
    editable: false,
  });
  expect((await viewer.request(path, command)).status).toBe(403);
  expect((await owner.request(path, command)).status).toBe(200);
  expect(await (await viewer.request(path)).json()).toMatchObject({
    editable: false,
    settings,
  });
  expect(await (await owner.request(otherPath)).json()).toMatchObject({
    articles: [],
    settings: { mode: "immediate" },
  });
}, 30_000);

test("Expired writer work cannot be submitted, and cancellation restores the queue exactly once", async () => {
  const { owner, path, scope, verify, workspace, base } = await project();
  const url = await verify(scope.projectId);
  const { workspaceId, projectId } = scope;
  const id = randomUUID(),
    ideaId = randomUUID(),
    taskId = randomUUID();
  const context = {
    settings,
    previous: "approved",
    earliest: null,
    authorization: randomUUID(),
    check: null,
  };
  const input = {
    profile: { url },
    keyword: "language courses",
    target: null,
    ownerFacts: ["Private instruction"],
  };
  const task = {
    id: taskId,
    step: "write",
    role: "writer",
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
    error: null,
    task: {
      kind: "generate",
      format: "json",
      search: false,
      state: { message: "Private prompt" },
      instructions: "Draft",
      maxOutputTokens: 800,
    },
  };
  const receipt = {
    id: randomUUID(),
    step: "extract",
    status: "complete",
    provider: "extractor",
    costMicros: 45,
  };
  const memo = {
    extract: {
      receipts: [receipt],
      read: { ok: true, page: { text: "Private raw page" } },
    },
  };
  await sql`insert into content_ideas(id,workspace_id,project_id,site,keyword,title,source,status,started_at)
 values(${ideaId},${workspaceId},${projectId},${url},${input.keyword},'Courses','owner','scheduled',now())`;
  await sql`insert into article_runs(id,workspace_id,project_id,idea_id,requester_id,context,input,memo,status,stage,step,task,next_at)
 values(${id},${workspaceId},${projectId},${ideaId},${owner.user.id},${JSON.stringify(context)}::text::jsonb,${JSON.stringify(input)}::text::jsonb,${JSON.stringify(memo)}::text::jsonb,'waiting','write','write',${JSON.stringify(task)}::text::jsonb,now()-interval '1 minute')`;
  const service = articleService(db, owner.user, scope, vault);
  expect(await service.tasks()).toEqual([]);
  await expect(
    service.submit({ id: taskId, text: "draft" }),
  ).rejects.toMatchObject({ code: "CONTENT_CHANGED" });
  const detail = await owner.request(path + "/" + id);
  expect(detail.status).toBe(200);
  const row = await detail.json();
  expect(row).toMatchObject({
    id,
    ideaId,
    status: "waiting",
    costMicros: 45,
    receipts: [receipt],
  });
  expect(JSON.stringify(row)).not.toContain("Private");
  const outsider = await session();
  expect((await outsider.request(path + "/" + id)).status).toBe(404);
  const sibling = await workspace.createProject(workspaceId, "Other site");
  await verify(sibling.id);
  const siblingPath = base + "/projects/" + sibling.id + "/content/articles";
  expect((await owner.request(siblingPath + "/" + id)).status).toBe(404);
  expect(
    (await owner.request(siblingPath, { action: "cancel", id })).status,
  ).toBe(404);
  expect(await (await owner.request(siblingPath)).json()).toMatchObject({
    articles: [],
  });
  expect(await (await owner.request(path)).json()).toMatchObject({
    articles: [{ id, step: "write", costMicros: 45 }],
  });
  const cancel = { action: "cancel", id };
  const stopped = await owner.request(path, cancel);
  expect(stopped.status).toBe(200);
  expect(await (await owner.request(path + "/" + id)).json()).toMatchObject({
    status: "cancelled",
    nextAt: null,
    taskId: null,
  });
  expect((await owner.request(path, cancel)).status).toBe(404);
  const [restored] =
    await sql`select status,started_at from content_ideas where id=${ideaId}`;
  expect(restored).toMatchObject({ status: "approved", started_at: null });
  const [count] =
    await sql`select exists(select from keyword_tasks where project_id=${projectId}) or exists(select from model_executions where project_id=${projectId}) as started`;
  expect(count.started).toBe(false);
}, 30_000);
