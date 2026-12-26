import { Inngest, NonRetriableError } from "inngest";
import { z } from "zod/mini";
import { resourceId } from "@repo/contracts";
import {
  claimInventories,
  inventoryRunner,
  type Database,
  type InventoryEvent,
  type InventoryReader,
} from "@repo/db";
import { buildDigest, crawlBatch, type CrawlCursor } from "worker/website";
import { captureSite } from "./site-preview";

const request = z.strictObject({
  workspaceId: resourceId,
  projectId: resourceId,
  id: resourceId,
  delivery: resourceId,
  checkpoint: z.int().check(z.nonnegative()),
});
const requested = "pedicule/inventory.requested";
const cancelled = "pedicule/inventory.cancelled";
const message = (data: InventoryEvent) => ({
  name: requested,
  id: data.delivery,
  data,
});
export type InventoryControl = {
  start: (workspaceId: string, projectId: string) => Promise<void>;
  cancel: (id: string) => Promise<void>;
};
export const websiteReader: InventoryReader = {
  read: (url, exclusions, cursor) =>
    crawlBatch(url, exclusions, cursor as CrawlCursor | null),
  digest: buildDigest,
  capture: captureSite,
};
export function inventoryWorkflows(
  client: Inngest,
  database: Database,
  vault: string | undefined,
  reader: InventoryReader,
) {
  const runner = inventoryRunner(database, vault, reader);
  const worker = client.createFunction(
    {
      id: "website-inventory",
      triggers: [{ event: requested }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      cancelOn: [{ event: cancelled, if: "async.data.id == event.data.id" }],
      retries: 4,
      checkpointing: { bufferedSteps: 1, maxRuntime: "5s" },
    },
    async ({ step, event }) => {
      const parsed = request.safeParse(event.data);
      if (!parsed.success)
        throw new NonRetriableError("Invalid inventory event");
      const run = parsed.data;
      for (let checkpoint = run.checkpoint; ; checkpoint++) {
        const result = await step.run("checkpoint-" + checkpoint, async () => {
          try {
            return await runner.advance({ ...run, checkpoint });
          } catch {
            throw new Error("Inventory step interrupted");
          }
        });
        if (result === "done") break;
        if (result === "poll") await step.sleep("profile-" + checkpoint, "5s");
      }
    },
  );
  const maintain = client.createFunction(
    {
      id: "website-maintenance",
      triggers: [{ cron: "* * * * *" }],
      retries: 2,
    },
    async ({ step }) => {
      const due = await step.run("claim", () => claimInventories(database));
      if (due.length) await step.sendEvent("dispatch", due.map(message));
    },
  );
  const control: InventoryControl = {
    async start(workspaceId, projectId) {
      const due = await claimInventories(database, { workspaceId, projectId });
      if (due.length) await client.send(due.map(message));
    },
    async cancel(id) {
      await client.send({
        name: cancelled,
        id: "inventory-cancel-" + id,
        data: { id },
      });
    },
  };
  return { worker, maintain, control };
}
