import type { intelligenceRunner } from "@repo/db";
import { understandSite } from "./site-intelligence";
import { discoverTopics } from "./discovery-intelligence";
import { intelligenceClient } from "./intelligence";

export type Analyst = {
  key: string;
  runner: ReturnType<typeof intelligenceRunner>;
};
export async function processDiscovery({ key, runner }: Analyst, id: string) {
  const job = await runner.claim(id);
  if (!job) return;
  let step = "Business profile";
  try {
    const profile =
      job.profile ??
      (await understandSite(
        intelligenceClient(runner, key, id, null),
        job.context,
      ));
    if (!job.profile && !(await runner.profile(job, profile))) return;
    step = "Topic analysis";
    const discovery = await discoverTopics(
      intelligenceClient(runner, key, id, profile),
      job.context,
    );
    await runner.finish(job, discovery, null);
  } catch (error) {
    const reason =
      error instanceof Error && error.message === "Analysis budget reached."
        ? "The analysis budget was reached."
        : "Review the sources and the request history.";
    await runner.finish(job, null, step + " stopped. " + reason);
  }
}
