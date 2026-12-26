import { setupGithub } from "./setup-github";
import type { Inngest } from "inngest";
import { resourceId } from "@repo/contracts";
import { dueResearchProjects, runResearchJob, type Database } from "@repo/db";
import * as provider from "worker/keywords";

export function researchWorkflows(
  client: Inngest,
  database: Database,
  vault: string | undefined,
  env: Record<string, string | undefined>,
) {
  const github = setupGithub(env.BETTER_AUTH_URL ?? "", env);
  const name = "pedicule/research.requested";
  const request = (projectId: string) => ({ name, data: { projectId } });
  const recover = client.createFunction(
    { id: "research-recovery", triggers: [{ cron: "* * * * *" }], retries: 2 },
    async ({ step }) => {
      if (!vault) return;
      const projects = await step.run("due", () =>
        dueResearchProjects(database),
      );
      if (projects.length)
        await step.sendEvent("resume", projects.map(request));
    },
  );
  const worker = client.createFunction(
    {
      id: "autonomous-research",
      triggers: [{ event: name }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      retries: 2,
    },
    async ({ event, step }) => {
      if (!vault) return;
      const projectId = resourceId.parse(event.data.projectId);
      const more = await step.run("research", () =>
        runResearchJob(database, vault, projectId, provider, github.check),
      );
      if (more) {
        await step.sleep("yield", "2s");
        await step.sendEvent("continue", request(projectId));
      }
    },
  );
  return {
    worker,
    recover,
    async dispatch(projectId: string) {
      await client.send(request(projectId));
    },
  };
}
