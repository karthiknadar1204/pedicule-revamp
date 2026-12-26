import { readGoogleConfig } from "@repo/config";
import { resourceId } from "@repo/contracts";
import {
  dueContentProjects,
  runContentJob,
  googleService,
  type ContentSource,
  type Database,
} from "@repo/db";
import { confirmZeroImpressions } from "@repo/google";
import type { Inngest } from "inngest";
import * as provider from "worker/keywords";
import { setupGithub } from "./setup-github";
import { googleAccess } from "./setup-google";

export function contentSource(
  database: Database,
  vault: string | undefined,
  env: Record<string, string | undefined>,
): ContentSource {
  const github = setupGithub(env.BETTER_AUTH_URL ?? "", env);
  const google = readGoogleConfig(env);
  return {
    check: github.check,
    async confirm(actor, scope, { link, articles }) {
      const store = googleService(
        database,
        actor,
        scope.workspaceId,
        scope.projectId,
        vault,
      );
      const matched = await googleAccess(
        store,
        google,
        link.grantId,
        "search",
        false,
        (token) => confirmZeroImpressions(token, link.property, articles),
      );
      return matched.length === 3;
    },
  };
}
export function contentWorkflows(
  client: Inngest,
  database: Database,
  vault: string | undefined,
  env: Record<string, string | undefined>,
) {
  const eventName = "pedicule/content.requested";
  const source = contentSource(database, vault, env);
  const event = (projectId: string) => ({
    name: eventName,
    data: { projectId },
  });
  const recover = client.createFunction(
    {
      id: "content-maintenance",
      triggers: [{ cron: "* * * * *" }],
      retries: 2,
    },
    async ({ step }) => {
      if (!vault) return;
      const projects = await step.run("due", () =>
        dueContentProjects(database),
      );
      if (projects.length) await step.sendEvent("wake", projects.map(event));
    },
  );
  const worker = client.createFunction(
    {
      id: "content-schedule",
      triggers: [{ event: eventName }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      retries: 2,
    },
    async ({ step, event: request }) => {
      if (!vault) return;
      const projectId = resourceId.parse(request.data.projectId);
      const more = await step.run("select", () =>
        runContentJob(database, vault, projectId, provider, source),
      );
      if (more) {
        await step.sleep("yield", "10s");
        await step.sendEvent("continue", event(projectId));
      }
    },
  );
  return {
    worker,
    recover,
    async dispatch(projectId: string) {
      await client.send(event(projectId));
    },
  };
}
