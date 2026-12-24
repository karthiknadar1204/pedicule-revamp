import { type intelligenceRunner, temporaryDatabaseError } from "@repo/db";
import { GithubError } from "@repo/github";
import { understandSite } from "./site-intelligence";
import { discoverTopics } from "./discovery-intelligence";
import { intelligenceClient } from "./intelligence";

export type Analyst = ReturnType<typeof intelligenceRunner>;
export async function processDiscovery(
  runner: Analyst,
  id: string,
  lease: string | null,
) {
  const job = lease ? await runner.resume(id, lease) : await runner.claim(id);
  if (!job) return null;
  try {
    if (!lease) {
      if (job.profile) return job.lease;
      const profile = await understandSite(
        intelligenceClient(runner, id, null),
        job.context,
      );
      return (await runner.profile(job, profile)) ? job.lease : null;
    }
    if (!job.profile) throw new Error("Profile unavailable");
    const discovery = await discoverTopics(
      intelligenceClient(runner, id, job.profile),
      job.context,
    );
    await runner.finish(job, discovery, null);
  } catch (error) {
    const temporary =
      temporaryDatabaseError(error) ||
      (error instanceof GithubError && error.code === "GITHUB_UNAVAILABLE");
    if (temporary && job.attempts < 3 && (await runner.retry(job))) return null;
    const reason =
      error instanceof GithubError
        ? temporary
          ? "GitHub is temporarily unavailable."
          : "Recheck access to the connected repository."
        : error instanceof Error &&
            error.message === "Project model connection unavailable."
          ? "Reconnect this project’s model connection."
          : "Review the sources and the request history.";
    const step = lease ? "Topic analysis" : "Business profile";
    await runner.finish(job, null, step + " stopped. " + reason);
  }
  return null;
}
