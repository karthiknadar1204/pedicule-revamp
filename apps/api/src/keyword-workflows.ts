import { dueKeywordProjects, runKeywordJobs, type Database } from "@repo/db";
import { resourceId } from "@repo/contracts";
import type { Inngest } from "inngest";
import * as provider from "worker/keywords";

export function keywordWorkflows(
  client: Inngest,
  database: Database,
  vault: string | undefined,
) {
  const request = (projectId: string, receiptId: string | null) => ({
    name: "pedicule/keywords.requested",
    data: { projectId, receiptId },
  });
  const recover = client.createFunction(
    { id: "keyword-recovery", triggers: [{ cron: "* * * * *" }], retries: 2 },
    async ({ step }) => {
      if (!vault) return;
      const due = await step.run("due", () => dueKeywordProjects(database));
      if (due.length)
        await step.sendEvent(
          "collect",
          due.map((projectId) => request(projectId, null)),
        );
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
      const receiptId =
        event.data.receiptId == null
          ? null
          : resourceId.parse(event.data.receiptId);
      const count = await step.run("run", () =>
        runKeywordJobs(database, vault, id, provider, receiptId),
      );
      if (count === 25) await step.sendEvent("continue", request(id, null));
      return count;
    },
  );
  return {
    worker,
    recover,
    async dispatch(projectId: string, receiptId?: string) {
      await client.send(request(projectId, receiptId ?? null));
    },
  };
}
