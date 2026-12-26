import { and, eq } from "drizzle-orm";
import type { CurrentUser, KeywordResponse } from "@repo/contracts";
import type { Database } from "./index";
import { keywordService } from "./keyword-service";
import type { KeywordProvider } from "./keyword-store";
import { keywordTasks } from "./keyword-schema";
import { runKeywordJobs } from "./keyword-jobs";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { contentIdeas, type Idea } from "./content-schema";
import type { Market } from "./keyword-rules";
import { WorkspaceError, type Tx } from "./tenant";

type Purchase = {
  database: Database;
  actor: CurrentUser;
  scope: ProviderScope;
  vault: string;
  provider: KeywordProvider;
  market: Market;
  row: Idea;
  guard: (tx: Tx) => Promise<void>;
};
export async function ownerMeasurements({
  database,
  actor,
  scope,
  vault,
  provider,
  market,
  row,
  guard,
}: Purchase) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const service = keywordService(database, actor, scope, vault, provider);
  const verification = row.verification!;
  async function measure(
    operation: "overview" | "difficulty",
  ): Promise<KeywordResponse | undefined | null> {
    let receipt = verification[operation];
    if (!receipt) {
      const quote = await service.quote({
        ...market,
        operation,
        keywords: [row.keyword],
        limit: 100,
        depth: 10,
        fresh: false,
      });
      receipt = quote.receiptIds[0]!;
      verification[operation] = receipt;
      await access("spend.write", async (tx) => {
        await guard(tx);
        await service.queueResearch(tx, quote);
        await tx
          .update(contentIdeas)
          .set({ verification })
          .where(
            and(matches(scope, contentIdeas), eq(contentIdeas.id, row.id)),
          );
      });
    }
    const id = receipt;
    const read = () =>
      access("spend.read", async (tx) => {
        const [task] = await tx
          .select()
          .from(keywordTasks)
          .where(and(matches(scope, keywordTasks), eq(keywordTasks.id, id)));
        return task;
      });
    let task = await read();
    if (task?.nextAt && +task.nextAt <= Date.now()) {
      await runKeywordJobs(database, vault, scope.projectId, provider, id);
      task = await read();
    }
    if (task?.nextAt) return null;
    return task?.status === "complete"
      ? (task.response ?? undefined)
      : undefined;
  }
  let volume: number | null = null;
  let difficulty: number | null = null;
  try {
    const overview = await measure("overview");
    if (overview === null) return null;
    const item =
      overview?.metrics?.find((m) => m.keyword === row.keyword) ??
      overview?.metrics?.[0];
    volume = item?.volume ?? null;
    difficulty = item?.difficulty ?? null;
    if (volume !== null && difficulty === null) {
      const scores = await measure("difficulty");
      if (scores === null) return null;
      difficulty =
        scores?.metrics?.find((m) => m.keyword === row.keyword)?.difficulty ??
        null;
    }
  } catch (error) {
    if (
      !(error instanceof WorkspaceError) ||
      error.code !== "CONNECTION_UNAVAILABLE"
    )
      throw error;
  }
  return { volume, difficulty };
}
