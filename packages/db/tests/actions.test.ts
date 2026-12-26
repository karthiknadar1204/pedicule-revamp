import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readWorkerDatabaseConfig,
  readMigrationConfig,
} from "@repo/config";
import { deliverySite } from "../../../apps/worker/tests/delivery-site";
import {
  actionService,
  authSchema,
  checkRunner,
  insightService,
  openDatabase,
  taskRunner,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { required } from "../src/tenant";

function person(name: string) {
  const id = randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    createdAt: new Date(),
    emailVerified: true,
  };
}

test("21A–C · review, publish, measure, roll back and reopen without overwriting previous decisions", async () => {
  const config = readDatabaseConfig(process.env);
  const background = readWorkerDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const uri of [
    config.DATABASE_URL,
    background.DATABASE_URL,
    DATABASE_URL_UNPOOLED,
  ])
    if (!["localhost", "127.0.0.1"].includes(new URL(uri).hostname))
      throw new Error("Actions require an isolated PostgreSQL instance");
  const db = connect(DATABASE_URL_UNPOOLED, 1);
  const api = openDatabase(config);
  const worker = openDatabase(background);
  const tasks = taskRunner(worker);
  const owner = person("Owner"),
    editor = person("Editor"),
    viewer = person("Viewer");
  const original =
    "Get an overview of your monthly accounts and import bank statements from your accounting software.";
  let description = original;
  const server = await deliverySite((request) => {
    const path = new URL(request.url).pathname;
    if (path === "/robots.txt") return new Response("User-agent: *\nAllow: /");
    if (path === "/go")
      return Response.redirect("http://reports.invalid/accounting", 308);
    if (path !== "/accounting") return new Response(null, { status: 404 });
    return new Response(
      `<html><title>Accounting</title><body><article><h1>Bookkeeping for freelancers</h1><p>${description}</p></article></body></html>`,
      { headers: { "Content-Type": "text/html" } },
    );
  });
  try {
    await api.db.insert(authSchema.user).values([owner, editor, viewer]);
    const day = 86400000;
    const today = new Date();
    const friday = new Date(
      Date.UTC(
        today.getUTCFullYear(),
        today.getUTCMonth(),
        today.getUTCDate() - ((today.getUTCDay() + 2) % 7) - 7,
        15,
      ),
    );
    const monday = new Date(friday.getTime() - 4 * day);
    const thursday = new Date(friday.getTime() - day);
    const seed = Bun.spawnSync([
      process.execPath,
      "--no-env-file",
      import.meta.dir + "/report-data.ts",
      owner.id,
      "single-miss",
      thursday.toISOString().slice(0, 10),
    ]);
    if (seed.exitCode) throw new Error(seed.stderr.toString());
    const {
      workspaceId: w,
      projectId: p,
      otherId,
    } = JSON.parse(seed.stdout.toString());
    const team = workspaceService(api, owner);
    for (const role of ["editor", "viewer"] as const) {
      const user = role === "editor" ? editor : viewer;
      const { token } = await team.invite(w, {
        email: user.email,
        role,
        projectIds: [p],
      });
      await workspaceService(api, user).accept(token);
    }
    const service = actionService(api, owner, w, p);
    const second = actionService(api, editor, w, p);
    const read = actionService(api, viewer, w, p);
    const inbox = insightService(api, owner, w, p);
    const proposal = required(
      (await inbox.refresh()).proposals.find((p) => p.level === "watch"),
    );
    const plan = {
      revision: proposal.revision,
      ownerId: owner.id,
      dueDate: friday.toISOString().slice(0, 10),
      scope: "Show a reconciliation example",
      criteria: "Increase mentions for freelancer questions",
    };
    expect((await second.report()).members.map((m) => m.id)).toEqual([
      editor.id,
      owner.id,
    ]);
    await expect(read.accept(proposal.id, plan)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      service.accept(proposal.id, { ...plan, ownerId: viewer.id }),
    ).rejects.toMatchObject({ code: "ACTION_ASSIGNEE" });
    let action = await service.accept(proposal.id, plan);
    const id = action.id;
    expect(action.promptIds).toHaveLength(1);
    expect(action.acceptedBy).toBe(owner.name);
    expect(action.deployments).toEqual([]);
    await expect(second.accept(proposal.id, plan)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      inbox.review(proposal.id, { action: "dismiss", revision: 2 }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      actionService(api, owner, w, otherId).update(id, {
        revision: 1,
        op: "close",
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.update(id, { revision: 1, op: "start" }),
    ).rejects.toMatchObject({ code: "ACTION_STATE" });
    action = await second.update(id, {
      revision: 1,
      op: "assign",
      ownerId: editor.id,
      dueDate: null,
    });
    expect(action.ownerName).toBe("Editor");
    await db`update actions set accepted_at=${monday.toISOString()} where id=${id}`;
    const url = "http://reports.invalid/accounting";
    async function inspect(address: string) {
      action = await service.update(id, {
        revision: action.revision,
        op: "inspect",
        url: address,
      });
      const { taskId } = required(action.inspection);
      expect(await tasks.claim(taskId, "website")).toBe(1);
      const input = await tasks.siteInput(taskId, 1);
      if (input?.kind !== "page_audit") throw new Error("Inspection missing");
      const result = await server.inspect(input.page);
      expect(await tasks.completePage(taskId, 1, result)).toBe(true);
      expect((await service.report()).actions[0]?.inspection).toMatchObject(
        address === url
          ? { state: "ready", directUrl: null }
          : { state: "failed", directUrl: url },
      );
      return taskId;
    }
    await inspect("http://reports.invalid/go");
    const first = await inspect(url);
    const activity = await team.searchActivity(w, {
      q: "action inspect",
      projectId: p,
    });
    expect(activity.records).toHaveLength(2);
    for (const entry of activity.records)
      expect(entry.label).toStartWith("Updated action inspect");
    expect(
      (
        await team.searchActivity(w, {
          q: "action inspect",
          projectId: otherId,
        })
      ).records,
    ).toHaveLength(0);
    await db`update page_versions set observed_at=${monday.toISOString()} where id=${first}`;
    await db`update page_inspections set created_at=${monday.toISOString()} where task_id=${first}`;
    description =
      "Acme helps freelancers reconcile a bank statement in four steps. Select a month, import transactions, match each receipt and confirm the balance.";
    const after = await inspect(url);
    action = await service.update(id, {
      op: "verify",
      revision: action.revision,
      publishedAt: friday.toISOString(),
      confirmation: null,
      rollback: false,
    });
    expect(action.status).toBe("verified");
    expect(action.deployments[0]).toMatchObject({
      beforeId: first,
      afterId: after,
      startedAt: null,
      readings: [],
    });
    action = await second.update(id, {
      op: "start",
      revision: action.revision,
    });
    const result = required(action.deployments[0]?.readings[0]);
    expect(result).toMatchObject({
      status: "insufficient",
      before: { answers: 1, to: friday.toISOString() },
      after: { answers: 0, from: friday.toISOString() },
    });
    expect(
      Date.parse(required(action.deployments[0]?.startedAt)),
    ).toBeGreaterThan(friday.getTime());
    await db`update detection_passes set due_at=now() where project_id=${p} and analyzed_at is null`;
    const [pass] =
      await db`select id from detection_passes where project_id=${p} and analyzed_at is null`;
    expect(await checkRunner(worker).detect(pass.id)).toBe(true);
    action = await service.update(id, {
      op: "pause",
      revision: action.revision,
    });
    await expect(
      service.update(id, { op: "measure", revision: action.revision }),
    ).rejects.toMatchObject({ status: 409 });
    action = await service.update(id, {
      op: "resume",
      revision: action.revision,
    });
    expect(action.deployments[0]?.readings).toEqual([result]);
    const rollbackAt = new Date().toISOString();
    description = original;
    await inspect(url);
    action = await service.update(id, {
      op: "verify",
      revision: action.revision,
      publishedAt: rollbackAt,
      confirmation: null,
      rollback: true,
    });
    expect(action.deployments).toHaveLength(2);
    expect(action.deployments[1]?.readings[0]?.status).toBe("invalid");
    expect(action.deployments[1]?.readings[1]).toEqual(result);
    expect(action.deployments[1]?.endedAt).toBe(rollbackAt);
    action = await service.update(id, {
      op: "start",
      revision: action.revision,
    });
    const concurrent = await Promise.allSettled([
      service.update(id, { op: "close", revision: action.revision }),
      second.update(id, { op: "pause", revision: action.revision }),
    ]);
    expect(concurrent.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(concurrent.find((r) => r.status === "rejected")?.reason.code).toBe(
      "ACTION_CHANGED",
    );
    action = required((await read.report()).actions[0]);
    if (action.status === "paused")
      action = await service.update(id, {
        op: "close",
        revision: action.revision,
      });
    const previous = action.deployments;
    action = await service.update(id, {
      op: "reopen",
      revision: action.revision,
    });
    expect(action.status).toBe("accepted");
    expect(action.deployments).toEqual(previous);
    expect(action.proposal).toEqual(proposal);
    expect(
      (
        await db`select id from audit_events where project_id=${p} and action='action.update'`
      ).length,
    ).toBe(action.revision);
  } finally {
    await server.close();
    await db`delete from "user" where id in (${owner.id},${viewer.id},${editor.id})`;
    await Promise.all([api.close(), worker.close(), db.close()]);
  }
}, 30000);
