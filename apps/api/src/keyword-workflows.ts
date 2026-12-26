import { dueKeywordProjects, runKeywordJobs, type Database } from "@repo/db";
import { resourceId } from "@repo/contracts";
import type { Inngest } from "inngest";
import * as provider from "worker/keywords";

export function keywordWorkflows(
  client: Inngest,
  database: Database,
  vault: string | undefined,
) {
  const request = (projectId: string) => ({
    name: "pedicule/keywords.requested",
    data: { projectId },
  });
  const recover = client.createFunction(
    { id: "keyword-recovery", triggers: [{ cron: "* * * * *" }], retries: 2 },
    async ({ step }) => {
      if (!vault) return;
      const due = await step.run("due", () => dueKeywordProjects(database));
      if (due.length) await step.sendEvent("collect", due.map(request));
    },
  );
  const worker = client.createFunction(
    {
      id: "keyword-research",
      triggers: [{ event: "pedicule/keywords.requested" }],
      concurrency: { limit: 1, key: "event.data.projectId" },
      retries: 2,
    },
    async ({ event, step }) => {
      const id = resourceId.parse(event.data.projectId);
      if (!vault) return;
      const count = await step.run("run", () =>
        runKeywordJobs(database, vault, id, provider),
      );
      if (count === 25) await step.sendEvent("continue", request(id));
      return count;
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
