import { and, eq, sql } from "drizzle-orm";
import type {
  CurrentUser,
  ExecutionRole,
  ModelTask,
  ModelAttempt,
  WriterTask,
} from "@repo/contracts";
import type { Database } from "./index";
import { researchSite } from "./research-site";
import { researchAuthorization } from "./research-input";
import { requestId } from "./research-provider";
import { articleAuthorization } from "./article-input";
import {
  articleRuns as runs,
  type ArticleRun,
  type ArticleStep,
} from "./article-schema";
import {
  ArticleModelError,
  ArticleUncertain,
  ArticleWait,
  type ArticleRuntime,
} from "./article-runtime";
import { keywordTasks as tasks } from "./keyword-schema";
import { keywordService } from "./keyword-service";
import { runKeywordJobs } from "./keyword-jobs";
import type { KeywordProvider } from "./keyword-store";
import { modelExecutions } from "./model-schema";
import { modelExecution } from "./model-execution";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { type Tx, WorkspaceError } from "./tenant";
import { day } from "./keyword-rules";

export class ArticlePaused extends Error {}
export type ReadPage = (
  url: string,
  language: string,
) => ReturnType<ArticleRuntime["read"]>;
export function leaseFor(scope: ProviderScope, run: ArticleRun) {
  return and(
    matches(scope, runs),
    eq(runs.id, run.id),
    eq(runs.status, "running"),
    eq(runs.nextAt, run.nextAt!),
  );
}
export async function authorizeArticle(
  tx: Tx,
  scope: ProviderScope,
  run: ArticleRun,
  vault: string,
  actor: string,
) {
  const { site, current, market, stored } = await researchSite(tx, scope);
  const { input, context } = run;
  if (site?.content?.pause) throw new ArticlePaused(site.content.pause.reason);
  if (
    !current ||
    site?.url !== input.profile.url ||
    actor !== run.requesterId ||
    market.language !== input.market.language ||
    market.country !== input.market.country ||
    JSON.stringify(stored?.research?.blockedTopics ?? []) !==
      JSON.stringify(input.profile.blockedTopics) ||
    (input.target &&
      !current.snapshot?.pages.some((page) => page.url === input.target))
  )
    throw new ArticlePaused(
      "The website or research settings changed. Check the article before continuing.",
    );
  const { authorization } = await researchAuthorization(tx, scope, vault);
  if (
    (await articleAuthorization(tx, scope, authorization)) !==
    context.authorization
  )
    throw new ArticlePaused(
      "The provider or model changed. Restore the selection or restart this article.",
    );
}

export function articleProvider(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string,
  provider: KeywordProvider,
  readPage: ReadPage,
  run: ArticleRun,
): ArticleRuntime {
  const {
    memo,
    input,
    context: { settings },
  } = run;
  const current = leaseFor(scope, run);
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const keywords = keywordService(database, actor, scope, vault, provider);
  const models = modelExecution(database, actor, scope, vault);
  const started = Date.now();
  const yieldIfNeeded = () => {
    if (Date.now() - started > 40000)
      throw new ArticleWait("Continuing from saved progress");
  };
  async function guard(tx: Tx) {
    yieldIfNeeded();
    const [row] = await tx.select({ id: runs.id }).from(runs).where(current);
    if (!row) throw new ArticlePaused("Article interrupted");
    await authorizeArticle(tx, scope, run, vault, actor.id);
  }
  async function save(
    tx: Tx,
    key: string,
    value: ArticleStep,
    task?: WriterTask,
  ) {
    const [row] = await tx
      .update(runs)
      .set({
        step: key,
        updatedAt: new Date(),
        memo: sql`${runs.memo} || ${JSON.stringify({ [key]: value })}::jsonb`,
        ...(task ? { task } : {}),
      })
      .where(current)
      .returning({ id: runs.id });
    if (!row) throw new ArticlePaused("Article interrupted");
    memo[key] = value;
  }
  async function execute(
    key: string,
    role: ExecutionRole,
    task: ModelTask,
    reduced: boolean,
  ) {
    const saved = memo[key] ?? {};
    const id = requestId(run.id, key + (saved.retry ? "." + saved.retry : ""));
    const validate = (
      answer: ModelAttempt,
    ): Promise<ModelAttempt> | ModelAttempt => {
      if (
        !reduced &&
        role === "writer" &&
        answer.failure === "truncated" &&
        !memo[key]?.batch &&
        !memo[key]?.answer
      ) {
        return execute(key + "-shorter", role, task, true);
      }
      if (answer.failure === "uncertain")
        throw new ArticleUncertain(
          "The provider did not confirm this request.",
        );
      if (
        answer.failure &&
        (role !== "planner" ||
          ["rejected", "unavailable", "refused"].includes(answer.failure))
      )
        throw new ArticleModelError(
          "The " +
            role +
            " response failed (" +
            answer.failure +
            "). Check the provider before resuming.",
        );
      return answer;
    };
    if (saved.answer) return validate(saved.answer);
    if (saved.receipts) {
      const [prior] = await access("spend.read", (tx) =>
        tx
          .select({ attempts: modelExecutions.attempts })
          .from(modelExecutions)
          .where(
            and(
              matches(scope, modelExecutions),
              eq(modelExecutions.role, role),
              eq(modelExecutions.requestKey, id),
            ),
          ),
      );
      const last = prior?.attempts.at(-1);
      if (!last)
        throw new ArticleUncertain("The original model response is missing.");
      return validate(last);
    }
    yieldIfNeeded();
    const delegated = role === "extractor" ? "researcher" : role;
    if (
      settings.mode === "agent" &&
      task.kind === "generate" &&
      settings.delegate.some((r) => r === delegated)
    ) {
      const expiresAt = new Date(Date.now() + day);
      if (run.task?.step === key)
        throw new ArticleModelError(
          "The agent task expired. Resume to issue a new task.",
        );
      const pending = {
        id,
        step: key,
        task,
        role,
        expiresAt: expiresAt.toISOString(),
        error: null,
      };
      await access("spend.write", async (tx) => {
        await guard(tx);
        await save(tx, key, saved, pending);
      });
      throw new ArticleWait("Waiting for a connected writer", expiresAt);
    }
    let answer: ModelAttempt | undefined;
    let attempts: ModelAttempt[] = [];
    if (settings.mode === "batch" && task.kind === "generate") {
      const { batchModel } = await import("./article-batch");
      const result = await batchModel(
        database,
        actor,
        scope,
        vault,
        task,
        saved.batch,
        async (batch) => {
          await access("spend.write", async (tx) => {
            if (batch.status === "submitting" || batch.status === "uploading")
              await guard(tx);
            await save(tx, key, { ...saved, batch });
          });
        },
        id,
        role,
      );
      if (result) {
        answer = result;
        attempts = memo[key]?.batch?.attempts ?? [answer];
      }
    }
    if (!answer) {
      const row = await (
        reduced
          ? models.retryTruncatedDraft(task, id, guard)
          : models.guardedRun(role, task, id, guard)
      ).catch((error) => {
        if (
          error instanceof WorkspaceError &&
          error.code === "REQUEST_CONFLICT"
        )
          throw new ArticleWait(
            "Waiting for an active provider request",
            new Date(Date.now() + 10000),
          );
        throw error;
      });
      if (row.status === "running")
        throw new ArticleWait(
          "Awaiting model confirmation",
          new Date(Date.now() + 15000),
        );
      attempts = row.attempts;
      answer = attempts.at(-1);
      if (!answer || row.status === "uncertain")
        throw new ArticleUncertain(
          "Model usage could not be confirmed. Check provider history before restarting.",
        );
    }
    const receipts = attempts.map((a) => ({
      step: key,
      id: a.responseId ?? id,
      status: a.failure ?? "complete",
      provider: a.actualModel ?? a.route.model,
      costMicros: a.usage?.costMicros ?? null,
    }));
    await access("spend.write", (tx) =>
      save(tx, key, {
        ...memo[key],
        receipts,
        ...(memo[key]?.batch ? { answer } : {}),
      }),
    );
    return validate(answer);
  }
  return {
    model: (key, role, task) => execute(key, role, task, false),
    async read(key, url, language) {
      const prior = memo[key]?.read;
      if (prior) return prior;
      yieldIfNeeded();
      const read = await readPage(url, language);
      await access("spend.write", (tx) => save(tx, key, { read }));
      return read;
    },
    async wait(key, ms) {
      const wake = memo[key]?.wake;
      const at = wake ? new Date(wake) : new Date(Date.now() + ms);
      if (!wake)
        await access("spend.write", (tx) =>
          save(tx, key, { wake: at.toISOString() }),
        );
      if (+at > Date.now())
        throw new ArticleWait("Waiting for a source redirect", at);
    },
    async search(key, keyword) {
      let id = memo[key]?.search;
      if (!id) {
        const quote = await keywords.quote({
          ...input.market,
          operation: "snapshot",
          fresh: true,
          depth: 20,
          limit: 100,
          keywords: [keyword],
        });
        const search = quote.receiptIds[0];
        if (!search)
          throw new ArticleModelError("No search receipt was issued.");
        await access("spend.write", async (tx) => {
          await guard(tx);
          await keywords.queueResearch(tx, quote);
          await save(tx, key, { search });
        });
        id = search;
      }
      if (!memo[key]?.receipts)
        await runKeywordJobs(database, vault, scope.projectId, provider, id);
      const [row] = await access("spend.read", (tx) =>
        tx
          .select()
          .from(tasks)
          .where(and(matches(scope, tasks), eq(tasks.id, id))),
      );
      if (!row)
        throw new ArticleUncertain("The paid search receipt is missing.");
      if (row.nextAt)
        throw new ArticleWait(
          "Waiting for fresh results",
          new Date(Math.max(+row.nextAt, Date.now() + 5000)),
        );
      if (!memo[key]?.receipts)
        await access("spend.write", (tx) =>
          save(tx, key, {
            search: row.id,
            receipts: [
              {
                step: key,
                provider: "DataForSEO",
                id: row.id,
                costMicros: row.response?.costMicros ?? null,
                status: row.status,
              },
            ],
          }),
        );
      if (!row.response || row.status === "uncertain")
        throw new ArticleUncertain(
          "The search provider did not confirm usage.",
        );
      if (row.response.status !== "complete")
        throw new ArticleModelError(
          "Search results are unavailable. Check the provider before retrying.",
        );
      return row.response;
    },
  };
}
