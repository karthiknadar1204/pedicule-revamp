import { Inngest } from "inngest";
import { memberId, resourceId } from "@repo/contracts";
import { z } from "zod/mini";
import { readGoogleConfig } from "@repo/config";
import {
  setupActor,
  googleService,
  pendingSetups,
  setupService,
  type Database,
  type PendingSetup,
} from "@repo/db";
import { qualifyWebsite, websiteAge } from "worker/website";
import type { InventoryControl } from "./inventory-workflows";
import { setupGithub } from "./setup-github";
import { verifySearch } from "./setup-google";

const workItem = z.strictObject({
  workspaceId: resourceId,
  projectId: resourceId,
  ownerId: memberId,
  id: resourceId,
});
const requested = "pedicule/setup.requested";
function work(items: PendingSetup[]) {
  return items.flatMap(({ inspection, activation, ...scope }) =>
    [inspection, activation].flatMap((id) =>
      id ? [{ id, name: requested, data: { ...scope, id } }] : [],
    ),
  );
}
export function setupWorkflows(
  client: Inngest,
  database: Database,
  vault: string | undefined,
  env: Record<string, string | undefined>,
  inventory: InventoryControl,
) {
  const github = setupGithub(env.BETTER_AUTH_URL ?? "", env);
  const google = readGoogleConfig(env);
  const runner = client.createFunction(
    {
      id: "website-setup",
      triggers: [{ event: requested }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      retries: 4,
      onFailure: async ({ event }) => {
        const parsed = workItem.safeParse(event.data.event.data);
        if (!parsed.success) return;
        const { ownerId, workspaceId, projectId, id } = parsed.data;
        const actor = await setupActor(database, ownerId);
        if (actor)
          await setupService(database, actor, {
            workspaceId,
            projectId,
          }).failed(id);
      },
    },
    async ({ event, step }) => {
      const { id, workspaceId, projectId, ownerId } = workItem.parse(
        event.data,
      );
      const scope = { workspaceId, projectId };
      const actor = await setupActor(database, ownerId);
      if (!actor) return;
      const service = setupService(database, actor, scope);
      const { site, setup } = await service.current();
      const inspect = setup.inspection === id;
      if (
        !inspect &&
        (setup.launch?.id !== id || setup.launch.status !== "queued")
      )
        return;
      await step.run("scan", () => inventory.start(workspaceId, projectId));
      const search = await step.run("search-console", () =>
        verifySearch(
          googleService(database, actor, workspaceId, projectId, vault),
          service,
          google,
          site,
          false,
        ),
      );
      if (inspect) {
        await step.run("qualify", async () => {
          const [info, age] = await Promise.all([
            setup.qualification ?? qualifyWebsite(site),
            websiteAge(site),
          ]);
          await service.inspected(id, info, age);
        });
        return;
      }
      const access = await step.run("repository", async () =>
        setup.repository?.ownerId === ownerId
          ? github.check(setup.repository)
          : ("revoked" as const),
      );
      await step.run("handoff", () =>
        service.advance(id, {
          github: access,
          google: search,
          available: true,
        }),
      );
    },
  );
  const recover = client.createFunction(
    {
      id: "website-setup-maintenance",
      triggers: [{ cron: "* * * * *" }],
      retries: 2,
    },
    async ({ step }) => {
      const events = await step.run("pending", async () =>
        work(await pendingSetups(database)),
      );
      if (events.length) await step.sendEvent("dispatch", events);
    },
  );
  async function dispatch(projectId: string) {
    const events = work(
      (await pendingSetups(database)).filter((s) => s.projectId === projectId),
    );
    if (events.length) await client.send(events);
  }
  return { runner, recover, dispatch };
}
