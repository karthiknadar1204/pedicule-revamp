import { type intelligenceRunner, temporaryDatabaseError } from "@repo/db";
import { GithubError } from "@repo/github";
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
    const temporary =
      temporaryDatabaseError(error) ||
      (error instanceof GithubError && error.code === "GITHUB_UNAVAILABLE");
    if (temporary && job.attempts < 3 && (await runner.retry(job))) return;
    const reason =
      error instanceof GithubError
        ? temporary
          ? "GitHub is temporarily unavailable."
          : "Recheck access to the connected repository."
        : error instanceof Error && error.message === "Analysis budget reached."
          ? "The analysis budget was reached."
          : "Review the sources and the request history.";
    await runner.finish(job, null, step + " stopped. " + reason);
  }
}
