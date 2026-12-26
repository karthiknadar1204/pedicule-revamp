import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { Inngest } from "inngest";
import { defaultUtilityModel } from "@repo/contracts";
import {
  authSchema,
  openDatabase,
  workflowService,
  workspaceService,
} from "@repo/db";
import { createWorkflows } from "../src/workflows";
import { projectCredential } from "./byok-fixture";
import { environment, until } from "./workflow-recovery/engine";
import { ledger, localDatabase } from "./workflow-recovery/local";

test("Inngest resumes a killed worker on either side of provider acceptance and durable receipt storage", async () => {
  const { config, sql } = localDatabase();
  const database = openDatabase(config);
  const user = () => ({
    id: randomUUID(),
    email: randomUUID() + "@example.org",
    name: "Workflow owner",
    emailVerified: true,
    createdAt: new Date(),
  });
  const owner = user();
  const otherOwner = user();
  const vault = randomBytes(32).toString("base64");
  const table = "recovery_" + randomUUID().replaceAll("-", "");
  const ledgerStore = ledger(sql, table);
  const runtime = await environment(table, vault);
  const sender = new Inngest({
    id: "recovery",
    isDev: true,
    baseUrl: runtime.baseUrl,
  });
  const workflows = createWorkflows(
    database,
    vault,
    runtime.settings,
    ledgerStore.provider(),
  );
  const agency = workspaceService(database, owner);

  async function project(actor: typeof owner, workspaceId: string) {
    const projectId = (
      await workspaceService(database, actor).createProject(
        workspaceId,
        "Recovery " + randomUUID().slice(0, 6),
      )
    ).id;
    const connectionId = await projectCredential(
      database,
      actor,
      workspaceId,
      projectId,
      vault,
      undefined,
      defaultUtilityModel.supplier,
    );
    const service = workflowService(database, actor, {
      workspaceId,
      projectId,
    });
    const input = () => ({
      requestKey: randomUUID(),
      mode: "test" as const,
      role: "assessment" as const,
      connectionId,
      version: 1,
      model: defaultUtilityModel.model,
    });
    async function state(id: string, status: string) {
      await until(status + " operation", async () =>
        (await service.list()).some((o) => o.id === id && o.status === status),
      );
      return (await service.list()).find((o) => o.id === id)!;
    }
    return { connectionId, service, input, state };
  }

  async function deliver(id: string, resource: string) {
    const { ids } = await sender.send({
      id: randomUUID(),
      name: "pedicule/workflow.requested",
      data: { id, resource, generation: 1 },
    });
    await completedEvent(ids[0]!);
    return ids[0]!;
  }
  async function completedEvent(eventId: string) {
    await until("delivery", async () => {
      const response = await fetch(
        runtime.baseUrl + "/v1/events/" + eventId + "/runs?poll=" + Date.now(),
      );
      const { data } = (await response.json()) as {
        data: { status: string }[];
      };
      return data.some((r) => r.status === "Completed");
    });
  }
  try {
    const [existing] =
      await sql`select count(*)::int as n from workflow_operations`;
    if (existing.n)
      throw new Error(
        "Recovery tests require an empty isolated workflow database",
      );
    await ledgerStore.create();
    await database.db.insert(authSchema.user).values([owner, otherOwner]);
    const workspaceId = (await agency.createWorkspace("Recovery")).id;
    const first = await project(owner, workspaceId);
    const sibling = await project(owner, workspaceId);
    const independent = await project(
      otherOwner,
      (
        await workspaceService(database, otherOwner).createWorkspace(
          "Independent",
        )
      ).id,
    );
    for (const pause of ["submit", "accepted", "finish"]) {
      const input = first.input();
      const { id } = await first.service.start(input);
      expect((await first.service.start(input)).id).toBe(id);
      await ledgerStore.interrupt(
        pause,
        id,
        async () => {
          await runtime.start(pause === "accepted" ? id : undefined);
          await until(
            "ready heartbeat",
            async () => (await workflows.health()) === "ready",
          );
          await workflows.dispatch(id);
        },
        runtime.stop,
      );
      const before = await ledgerStore.read(id);
      expect(before.probes).toBe(1);
      expect(before.submissions).toBe(pause === "submit" ? 0 : 1);
      const [receipt] =
        await sql`select count(*)::int as n from provider_verifications where id=${id}`;
      expect(receipt.n).toBe(pause === "finish" ? 1 : 0);
      await runtime.start();
      if (pause === "submit") {
        const other = await first.service.start({
          ...first.input(),
          mode: "access",
        });
        await workflows.dispatch(other.id);
        await first.state(other.id, "completed");
        const [order] =
          await sql`select l.probed_at >= v.created_at as serialized from ${sql(table)} l
          join provider_verifications v on v.id=${id} where l.operation=${other.id}`;
        expect(order.serialized).toBe(true);
        expect(await ledgerStore.read(other.id)).toMatchObject({
          probes: 1,
          submissions: 0,
        });
      }
      if (pause === "accepted") {
        const pending = await first.state(id, "uncertain");
        expect(pending.canReconcile).toBe(true);
        expect(pending.canRetry).toBe(false);
        await expect(first.service.retry(id)).rejects.toThrow();
        await expect(first.service.start(first.input())).rejects.toMatchObject({
          code: "REQUEST_CONFLICT",
        });
        await Promise.all(
          [sibling, independent].map(async (other) => {
            const secondary = await other.service.start(other.input());
            await deliver(secondary.id, other.connectionId);
            await other.state(secondary.id, "completed");
            expect((await ledgerStore.read(secondary.id)).submissions).toBe(1);
          }),
        );
        expect(await first.service.reconcile(id, before.response)).toEqual({
          id,
        });
        await workflows.dispatch(id);
      }
      const completed = await first.state(id, "completed");
      await deliver(id, first.connectionId);
      const after = await ledgerStore.read(id);
      expect(after).toMatchObject({
        probes: 1,
        submissions: 1,
        recoveries: pause === "accepted" ? 1 : 0,
      });
      expect(completed.responseId).toBe(after.response);
      expect(completed.costMicros).toBe(after.cost);
      const receipts =
        await sql`select cost_micros::int from provider_verifications where id=${id}`;
      expect(receipts).toHaveLength(1);
      expect(receipts[0].cost_micros).toBe(after.cost);
      await runtime.stop();
    }
    const cancelled = await first.service.start(first.input());
    await first.service.cancel(cancelled.id);
    await runtime.start();
    const persisted = await deliver(cancelled.id, first.connectionId);
    await runtime.stop();
    await runtime.restart();
    await completedEvent(persisted);
    await first.state(cancelled.id, "cancelled");
    expect(await ledgerStore.read(cancelled.id)).toBeUndefined();
  } finally {
    await runtime.close();
    await ledgerStore.drop();
    await sql`delete from api_builds where revision=${runtime.settings.BUILD_REVISION}`;
    await sql`delete from "user" where id in (${owner.id}, ${otherOwner.id})`;
    await Promise.all([sql.close(), database.close()]);
  }
}, 360_000);
