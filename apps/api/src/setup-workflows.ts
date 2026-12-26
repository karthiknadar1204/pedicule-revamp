import { Inngest } from "inngest";
import { memberId, resourceId } from "@repo/contracts";
import { z } from "zod/mini";
import { readGoogleConfig } from "@repo/config";
import {
  setupActor,
  WorkspaceError,
  googleService,
  pendingSetups,
  setupService,
  type Database,
  type PendingSetup,
} from "@repo/db";
import { qualifyWebsite, websiteAge } from "worker/website";
import type { InventoryControl } from "./inventory-workflows";
import { setupGithub } from "./setup-github";
import { githubApp } from "./setup-github-client";
import { reviewRepository } from "./repository-inspection";
import { cleanPreview, previewRepository } from "./repository-preview";
import { verifySearch } from "./setup-google";

const workItem = z.strictObject({
  workspaceId: resourceId,
  projectId: resourceId,
  ownerId: memberId,
  id: resourceId,
});
const requested = "pedicule/setup.requested";
function work(items: PendingSetup[]) {
  return items.flatMap(({ inspection, activation, review, ...scope }) =>
    [inspection, activation, review].flatMap((id) =>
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
  const app = githubApp(env);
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
        if (!actor) return;
        const service = setupService(database, actor, {
          workspaceId,
          projectId,
        });
        const { setup } = await service.current();
        if (
          setup.githubJob === id &&
          setup.repositoryReview?.inspection?.preview?.status === "pending"
        )
          await cleanPreview(id, env).catch(() =>
            console.warn(
              JSON.stringify({ event: "preview_cleanup_failed", id }),
            ),
          );
        await service.failed(id);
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
      if (setup.githubJob === id && setup.repository?.ownerId === ownerId) {
        const repo = setup.repository;
        if (!app) return service.failed(id);
        const pending = await step.run("review-repository", async () => {
          const { used } = await service.previous();
          try {
            const { selected, review } = await reviewRepository(
              app,
              repo,
              await service.repositoryInputs(),
              used,
              setup.repositoryReview?.previous ?? null,
            );
            await service.bind(selected, {
              expected: repo,
              completed: { job: id, review },
            });
            return review.inspection?.preview?.status === "pending";
          } catch (error) {
            if (!(error instanceof WorkspaceError)) throw error;
            if (error.code === "GITHUB_ACCESS") await service.revoke(repo, id);
            else if (
              [
                "GITHUB_CHANGED",
                "GITHUB_IN_USE",
                "GITHUB_UNSAFE",
                "GITHUB_TOO_LARGE",
                "GITHUB_EMPTY",
              ].includes(error.code)
            )
              await service.failed(id);
            else if (error.code === "SETUP_CHANGED") await service.failed(id);
            else throw error;
            return false;
          }
        });
        if (pending)
          await step.run("preview-repository", async () => {
            const { setup: current } = await service.current();
            const next = current.repository,
              review = current.repositoryReview,
              inspection = review?.inspection;
            if (
              current.githubJob !== id ||
              next?.ownerId !== ownerId ||
              !inspection ||
              inspection.sha !== next.sha ||
              inspection.preview?.status !== "pending"
            )
              return;
            const input = await service.repositoryInputs();
            if (input.site !== inspection.site || !input.verified)
              return service.failed(id);
            try {
              const preview = await previewRepository(
                app,
                next,
                inspection,
                id,
                input.exclusions,
                env,
              );
              const status = await github.check(next);
              if (status === "revoked") return service.revoke(next, id);
              if (
                status === "changed" ||
                status === "unknown" ||
                (next.canPublish && status === "read_only")
              )
                return service.failed(id);
              await service.bind(next, {
                expected: next,
                completed: {
                  job: id,
                  review: { ...review, inspection: { ...inspection, preview } },
                },
              });
            } catch (error) {
              if (!(error instanceof WorkspaceError)) throw error;
              if (error.code === "GITHUB_ACCESS")
                return service.revoke(next, id);
              if (error.code === "GITHUB_CHANGED") return service.failed(id);
              if (error.code === "SETUP_CHANGED") return service.failed(id);
              throw error;
            }
          });
        return;
      }
      const inspect = setup.inspection === id;
      if (
        !inspect &&
        (setup.launch?.id !== id || setup.launch.status !== "queued")
      )
        return;
      if (inspect || !setup.launch?.researchAuthorization)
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
      const live = { github: access, google: search, available: true };
      if (!setup.launch?.researchAuthorization) {
        await step.run("handoff", () => service.advance(id, live));
        return;
      }
      await step.run("first-research", async () => {
        try {
          if (await service.prepareResearch(id, live, vault)) {
            await service.firstResearch(id, live, vault);
            return;
          }
          await inventory.start(workspaceId, projectId);
        } catch (error) {
          if (!(error instanceof WorkspaceError)) throw error;
          await service.failed(id, error.code);
        }
      });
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
