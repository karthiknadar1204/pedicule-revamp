import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  defaultUtilityModel,
  workflowOperation,
  type StartWorkflow,
} from "@repo/contracts";
import { eq } from "drizzle-orm";
import {
  authSchema,
  dueWorkflows,
  openDatabase,
  workflowProvider,
  workflowRunner,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { setScope, tenant } from "../src/tenant";
import { operations } from "../src/workflow-schema";
import { maxAttempts, workflowService } from "../src/workflows";
import { projectCredential } from "./project-credential";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Workflow tests require isolated local PostgreSQL");
}
const db = connect(DATABASE_URL_UNPOOLED, 1);
const api = openDatabase(config);
const unconfigured = workflowRunner(api, undefined, workflowProvider);
const vault = randomBytes(32).toString("base64");

function actor(name: string) {
  const id = randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
}
const owner = actor("Owner");
const outside = actor("Outsider");
const admin = actor("Administrator");
const agency = workspaceService(api, owner);
let workspaceId: string;

beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, outside, admin]);
  workspaceId = (await agency.createWorkspace("Workflows")).id;
});
afterAll(async () => {
  await db`delete from "user" where id in (${owner.id},${outside.id},${admin.id})`;
  await Promise.all([db.close(), api.close()]);
});

async function project(name: string) {
  const projectId = (await agency.createProject(workspaceId, name)).id;
  const scope = { workspaceId, projectId };
  const credential = await projectCredential(
    api,
    owner,
    workspaceId,
    projectId,
    "openai",
    vault,
  );
  const input: StartWorkflow = {
    role: "assessment",
    mode: "access",
    model: defaultUtilityModel.model,
    connectionId: credential.id,
    version: credential.version,
    requestKey: randomUUID(),
  };
  return {
    scope,
    input,
    credential,
    service: workflowService(api, owner, scope),
  };
}

test("simultaneous starts return one operation and one request cannot authorize a different action", async () => {
  const { service, input, credential } = await project("Idempotency");
  const [first, second] = await Promise.all([
    service.start(input),
    service.start(input),
  ]);
  expect(second).toEqual(first);
  for (const change of [
    { mode: "test" as const },
    { role: "onboarding" as const },
    { requestKey: randomUUID() },
  ]) {
    await expect(service.start({ ...input, ...change })).rejects.toMatchObject({
      code: "REQUEST_CONFLICT",
    });
  }
  const rows = await service.list();
  expect(rows).toHaveLength(1);
  expect(workflowOperation.parse(rows[0])).toMatchObject({
    id: first.id,
    stage: "probe",
    status: "queued",
    canCancel: true,
    canRetry: false,
    stalled: false,
    attempts: 0,
  });
  expect(JSON.stringify(rows)).not.toContain(credential.key);
  await service.cancel(first.id);
  expect(await service.start(input)).toEqual(first);
  await expect(service.retry(first.id)).rejects.toMatchObject({
    code: "QUEUE_CHANGED",
  });
  expect(await service.list()).toMatchObject([
    { id: first.id, status: "cancelled", canCancel: false },
  ]);
  const next = await service.start({ ...input, requestKey: randomUUID() });
  expect(next.id).not.toBe(first.id);
});

test("workflow history, controls and connections enforce project ownership in both the service and SQL", async () => {
  const { service, input, scope } = await project("Owner project");
  const sibling = await project("Sibling");
  const { id } = await service.start(input);
  const invitation = await agency.invite(workspaceId, {
    email: admin.email,
    role: "admin",
    projectIds: [scope.projectId],
  });
  await workspaceService(api, admin).accept(invitation.token);
  for (const [user, status] of [
    [outside, 404],
    [admin, 403],
  ] as const) {
    const forbidden = workflowService(api, user, scope);
    await expect(forbidden.list()).rejects.toMatchObject({ status });
    await expect(forbidden.start(input)).rejects.toMatchObject({ status });
    await expect(forbidden.cancel(id)).rejects.toMatchObject({ status });
  }
  expect(await sibling.service.list()).toEqual([]);
  await expect(sibling.service.cancel(id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(sibling.service.start(input)).rejects.toMatchObject({
    code: "STALE_CONNECTION",
  });
  expect(
    await sibling.service.start({
      ...sibling.input,
      requestKey: input.requestKey,
    }),
  ).not.toEqual({ id });
  for (const [user, projectId] of [
    [owner, sibling.scope.projectId],
    [admin, scope.projectId],
    [outside, scope.projectId],
  ] as const) {
    await api.db.transaction(async (tx) => {
      await setScope(tx, user.id, workspaceId, projectId, "");
      expect(
        await tx.select().from(operations).where(eq(operations.id, id)),
      ).toEqual([]);
      expect(
        await tx
          .update(operations)
          .set({ error: "overwritten" })
          .where(eq(operations.id, id))
          .returning(),
      ).toEqual([]);
    });
  }
  await expect(
    tenant(api, owner).scoped(
      workspaceId,
      scope.projectId,
      "write",
      async (tx) => {
        await tx
          .update(operations)
          .set({ connectionId: sibling.input.connectionId })
          .where(eq(operations.id, id));
      },
    ),
  ).rejects.toMatchObject({ cause: { code: "42501" } });
  expect(await service.list()).toMatchObject([{ id, error: null }]);
});

test("failure before submission keeps the request identity, blocks competing retries and refuses revoked keys", async () => {
  const { service, input, credential } = await project("Safe retry");
  await expect(
    service.start({ ...input, version: input.version + 1 }),
  ).rejects.toMatchObject({ code: "STALE_CONNECTION" });
  const { id } = await service.start(input);
  const [first] = await dueWorkflows(api, id);
  await unconfigured.run(first!, randomUUID(), "probe");
  expect(await service.list()).toMatchObject([
    {
      status: "failed",
      error: "CONNECTION_UNAVAILABLE",
      canRetry: true,
      canCancel: false,
      canReconcile: false,
    },
  ]);
  const competing = await service.start({ ...input, requestKey: randomUUID() });
  await expect(service.retry(id)).rejects.toMatchObject({
    code: "REQUEST_CONFLICT",
  });
  await service.cancel(competing.id);
  expect(await service.retry(id)).toEqual({ id });
  expect(await service.start(input)).toEqual({ id });
  const [row] =
    await db`select generation,request_key,status,error from workflow_operations where id=${id}`;
  expect(row).toMatchObject({
    generation: 2,
    request_key: input.requestKey,
    status: "queued",
    error: null,
  });
  const [second] = await dueWorkflows(api, id);
  await credential.service.credentials.revoke(credential.id, {
    version: credential.version,
  });
  await workflowRunner(api, vault, workflowProvider).run(
    second!,
    randomUUID(),
    "probe",
  );
  await expect(service.retry(id)).rejects.toMatchObject({
    code: "CONNECTION_UNAVAILABLE",
  });
});

test("an uncertain charge can only resume as a receipt lookup", async () => {
  const { service, input } = await project("Recovery");
  const request = { ...input, mode: "test" as const };
  const { id } = await service.start(request);
  await db`update workflow_operations set status='running',stage='submit',claim=${randomUUID()},attempts=1,
    submitted_at=now()-interval '21 minutes',next_at=now()-interval '1 minute' where id=${id}`;
  expect(await dueWorkflows(api, id)).toEqual([]);
  expect(await service.list()).toMatchObject([
    { canRetry: false, canCancel: false, canReconcile: true },
  ]);
  await expect(
    service.start({ ...request, requestKey: randomUUID() }),
  ).rejects.toMatchObject({ code: "REQUEST_CONFLICT" });
  await expect(service.cancel(id)).rejects.toMatchObject({
    code: "QUEUE_CHANGED",
  });
  await expect(service.retry(id)).rejects.toMatchObject({
    code: "QUEUE_CHANGED",
  });
  await expect(service.reconcile(id, "invalid")).rejects.toMatchObject({
    code: "INVALID_INPUT",
  });
  const receipt = "resp_" + randomUUID();
  expect(await service.reconcile(id, receipt)).toEqual({ id });
  await expect(service.reconcile(id, receipt)).rejects.toMatchObject({
    code: "QUEUE_CHANGED",
  });
  expect(await service.list()).toMatchObject([
    {
      id,
      stage: "collect",
      responseId: receipt,
      status: "queued",
      canCancel: false,
      canRetry: false,
      canReconcile: false,
    },
  ]);
});

test("an unexpired claim stays exclusive and stale generations lose authority after reclaim or cancellation", async () => {
  const { service, input } = await project("Lease");
  const { id } = await service.start({ ...input, mode: "test" });
  const [initial] = await dueWorkflows(api, id);
  const claim = randomUUID();
  await db`update workflow_operations set status='running',claim=${claim},attempts=1,
    stage='submit',next_at=now()+interval '2 minutes' where id=${id}`;
  expect(await dueWorkflows(api, id)).toEqual([]);
  await unconfigured.run(initial!, randomUUID(), "submit");
  expect(await service.list()).toMatchObject([
    { status: "running", stalled: false },
  ]);
  await db`update workflow_operations set next_at=now()-interval '1 minute' where id=${id}`;
  expect(await service.list()).toMatchObject([{ stalled: true }]);
  const [next] = await dueWorkflows(api, id);
  expect(next).toEqual({ id, resource: input.connectionId, generation: 2 });
  await unconfigured.run(initial!, claim, "submit");
  await unconfigured.run(
    { ...next!, resource: randomUUID() },
    randomUUID(),
    "submit",
  );
  await unconfigured.run(next!, randomUUID(), "probe");
  expect(await service.list()).toMatchObject([
    {
      status: "queued",
      attempts: 1,
      stage: "submit",
      stalled: false,
      canCancel: true,
    },
  ]);
  await service.cancel(id);
  await unconfigured.run(next!, randomUUID(), "submit");
  expect(await dueWorkflows(api, id)).toEqual([]);
  expect(await service.list()).toMatchObject([
    { status: "cancelled", costMicros: null },
  ]);
});

test("a different operation on a busy connection waits without consuming an attempt", async () => {
  const { service, input } = await project("Busy");
  const first = await service.start(input);
  const second = await service.start({
    ...input,
    mode: "test",
    requestKey: randomUUID(),
  });
  await db`update workflow_operations set status='running',claim=${randomUUID()},attempts=1,
    next_at=now()+interval '2 minutes' where id=${first.id}`;
  const [event] = await dueWorkflows(api, second.id);
  const wait = await unconfigured.run(event!, randomUUID(), "probe");
  expect(wait?.event).toEqual({ ...event!, generation: 2 });
  expect((await service.list()).find((x) => x.id === second.id)).toMatchObject({
    attempts: 0,
    stage: "probe",
    status: "waiting",
    canCancel: true,
    costMicros: null,
  });
  expect(await dueWorkflows(api, second.id)).toEqual([]);
  await service.cancel(first.id);
  await db`update workflow_operations set next_at=now() where id=${second.id}`;
  const [next] = await dueWorkflows(api, second.id);
  expect(next).toEqual(wait!.event);
  await unconfigured.run(next!, randomUUID(), "probe");
  expect((await service.list()).find((x) => x.id === second.id)).toMatchObject({
    status: "failed",
    error: "CONNECTION_UNAVAILABLE",
    costMicros: null,
  });
});

test("queue health separates overdue, active and exhausted work by project and failure window", async () => {
  const { service, input } = await project("Health");
  const sibling = await project("Unrelated");
  const a = await service.start(input);
  const b = await service.start({
    ...input,
    mode: "test",
    requestKey: randomUUID(),
  });
  await db`update workflow_operations set next_at=now()-interval '3 minutes' where id=${a.id}`;
  await db`update workflow_operations set status='running', claim=${randomUUID()},attempts=${maxAttempts},next_at=now()+interval '1 minute' where id=${b.id}`;
  expect((await service.history()).queue).toEqual({
    pending: 1,
    inFlight: 1,
    failed: 0,
    failedKinds: [],
    wedged: 0,
    oldestPendingMinutes: 3,
  });
  await db`update workflow_operations set next_at=now()-interval '1 minute' where id=${b.id}`;
  expect((await service.history()).queue).toMatchObject({
    inFlight: 0,
    wedged: 1,
  });
  await dueWorkflows(api, b.id);
  expect((await service.history()).queue).toMatchObject({
    failed: 1,
    failedKinds: ["test"],
    wedged: 0,
  });
  expect((await sibling.service.history()).queue).toEqual({
    pending: 0,
    inFlight: 0,
    failed: 0,
    failedKinds: [],
    wedged: 0,
    oldestPendingMinutes: null,
  });
  await db`update workflow_operations set created_at=now()-interval '8 days' where id=${b.id}`;
  const history = await service.history();
  expect(history.queue).toMatchObject({ failed: 0, failedKinds: [] });
  expect(history.operations.find((x) => x.id === b.id)?.status).toBe("failed");
});

test("a worker crash at the attempt limit does not block other projects or duplicate recovered receipts", async () => {
  const exhausted = await project("Exhausted");
  const failed = await exhausted.service.start(exhausted.input);
  await db`update workflow_operations set status='running',claim=${randomUUID()},attempts=${maxAttempts},
    next_at=now()-interval '1 second' where id=${failed.id}`;
  for (const valid of [true, false]) {
    const { service, input, credential } = await project(
      valid ? "Stored" : "Invalid",
    );
    const { id } = await service.start({ ...input, mode: "test" });
    const receipt = "resp_" + randomUUID();
    await db`insert into provider_verifications(id,workspace_id,project_id,connection_id,version,supplier,model,
      search,input_tokens,output_tokens,cached_tokens,searches,cost_micros)
      select id,workspace_id,project_id,connection_id,version,'openai',model,false,10,2,0,0,5
      from workflow_operations where id=${id}`;
    await db`update workflow_operations set status='running',claim=${randomUUID()},stage='finish',
      attempts=${maxAttempts},submitted_at=now()-interval '21 minutes',next_at=now()-interval '1 second',
      response_id=${receipt},error=${valid ? null : "INVALID_RESULT"} where id=${id}`;
    const events = await dueWorkflows(api);
    expect(events.some((event) => event.id === failed.id)).toBe(false);
    const event = events.find((event) => event.id === id)!;
    expect(event.generation).toBe(2);
    await Promise.all([
      unconfigured.run(event, randomUUID(), "finish"),
      unconfigured.run(event, randomUUID(), "finish"),
    ]);
    expect(await dueWorkflows(api, id)).toEqual([]);
    expect(await service.list()).toMatchObject([
      {
        id,
        status: valid ? "completed" : "failed",
        stage: "finish",
        error: valid ? null : "INVALID_RESULT",
        responseId: receipt,
        costMicros: 5,
        attempts: maxAttempts,
        canRetry: false,
        canCancel: false,
      },
    ]);
    expect((await credential.service.get()).usage).toMatchObject({
      spentUnits: 1,
      spentMicros: 5,
    });
  }
  expect(await exhausted.service.list()).toMatchObject([
    {
      id: failed.id,
      status: "failed",
      error: "RETRIES_EXHAUSTED",
      canRetry: true,
    },
  ]);
});
