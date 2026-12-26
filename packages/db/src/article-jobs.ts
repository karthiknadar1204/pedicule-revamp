import { and, lte, sql } from "drizzle-orm";
import type { Database } from "./index";
import type { KeywordProvider } from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import { articleRuns as runs, type ArticleRun } from "./article-schema";
import {
  articleProvider,
  authorizeArticle,
  ArticlePaused,
  leaseFor,
  type ReadPage,
} from "./article-provider";
import {
  ArticleWait,
  ArticleUncertain,
  ArticlePark,
  ArticleModelError,
} from "./article-runtime";
import { queueNative } from "./native-plan";
import { newHistory } from "./editorial-service";
import { reviewPass, reviewContext } from "./editorial-workflow";
import { preferences, queueNotice } from "./notification-planner";
import { collectEvidence } from "./article-evidence";
import { planArticle, outlineSignature, writeArticle } from "./article-writer";
import { spendingAccess } from "./provider-access";
import { setupActor } from "./setup";
import { changeIdea, note, saveContent } from "./content-service";
import { contentState } from "./content-view";
import { holdResearch, type ContentSource } from "./content-jobs";
import { WorkspaceError, type Tx } from "./tenant";

export async function dueArticleProjects(database: Database) {
  const { rows } = await database.db.execute<{ projectId: string }>(
    sql`select "projectId" from pedicule.article_due(null)`,
  );
  return rows.map((r) => r.projectId);
}
export async function runArticleJob(
  database: Database,
  vault: string,
  projectId: string,
  provider: KeywordProvider,
  read: ReadPage,
  source: ContentSource,
) {
  const { rows } = await database.db.execute<
    ProviderScope & { actorId: string }
  >(sql`select * from pedicule.article_due(${projectId})`);
  const entry = rows[0];
  if (!entry) return false;
  const { workspaceId, actorId } = entry;
  const actor = await setupActor(database, actorId);
  if (!actor) return false;
  const scope = { workspaceId, projectId };
  const access = spendingAccess(database, actor, workspaceId, projectId);
  const run = await access("spend.write", async (tx) => {
    const [leased] = await tx
      .update(runs)
      .set({
        status: "running",
        reason: null,
        updatedAt: new Date(),
        nextAt: new Date(Date.now() + 300000),
      })
      .where(and(matches(scope, runs), lte(runs.nextAt, new Date())))
      .returning();
    return leased;
  });
  if (!run) return false;
  const where = leaseFor(scope, run);
  async function checkpoint(tx: Tx, patch: Partial<ArticleRun>) {
    const [row] = await tx
      .update(runs)
      .set({ ...patch, updatedAt: new Date() })
      .where(where)
      .returning({ id: runs.id });
    return !!row;
  }
  async function finish(row: ArticleRun, patch: Partial<ArticleRun>) {
    return access("spend.write", async (tx) => {
      const now = new Date();
      const state = await contentState(tx, scope, actorId, vault, now, null);
      const idea = state.active;
      if (
        !idea ||
        idea.id !== row.ideaId ||
        state.config.site !== row.input.profile.url
      )
        return checkpoint(tx, {
          status: "cancelled",
          reason: "The selected topic changed.",
          nextAt: null,
          task: null,
        });
      const history = patch.editorial;
      const revision = history?.revisions.at(-1);
      if (
        history?.state === "ready" &&
        revision &&
        !row.context.verification?.manual &&
        state.research.site?.setup?.editorial?.review === false
      ) {
        history.state = "approved";
        history.decisions.push({
          at: now.toISOString(),
          revision: revision.revision,
          action: "automatic",
        });
        patch.step = "Approved for implementation";
        patch.context = {
          ...(patch.context ?? row.context),
          native: queueNative(
            state.research.site,
            actorId,
            patch.plan ?? row.plan,
            history,
            now,
            false,
          ),
        };
      }
      if (!(await checkpoint(tx, { ...patch, nextAt: null, task: null })))
        return false;
      const { config } = state;
      const previous = row.context.previous;
      if (patch.status === "completed") {
        await changeIdea(tx, state, idea, {
          status: "review",
          title: patch.plan?.title ?? idea.title,
          position: null,
          reason: null,
        });
        config.message = patch.step ?? "Draft ready for review";
        if (
          history &&
          revision &&
          (history.state === "ready" || history.state === "blocked")
        ) {
          const owner = (await preferences(tx, scope, actorId)).at(-1);
          if (owner?.settings.alerts)
            await queueNotice(
              tx,
              scope,
              owner,
              {
                key: ["editorial", row.id, revision.revision].join(":"),
                subject: config.message,
                body: revision.title,
                reportId: null,
                alertIds: [],
              },
              false,
            );
        }
      } else {
        const revision = previous === "review";
        await changeIdea(tx, state, idea, {
          status: revision ? "review" : "parked",
          position: null,
          startedAt: revision ? idea.startedAt : null,
          reason: patch.reason,
        });
        config.message = patch.reason ?? "Set aside";
        config.earliest = row.context.earliest;
        const check = row.context.check;
        if (
          check &&
          (check.manual || config.enabled) &&
          !config.pause &&
          ++check.refused < 4
        )
          config.check = check;
      }
      const more = !config.pause && (config.enabled || !!config.check);
      await saveContent(tx, state, config, more ? now : null);
      await note(
        actor!,
        tx,
        scope,
        config.message.slice(0, 180) + " · " + idea.keyword,
      );
      return false;
    });
  }
  try {
    if (await holdResearch(database, actor, scope, vault, source))
      throw new ArticlePaused("Content automation is paused.");
    await access("spend.read", (tx) =>
      authorizeArticle(tx, scope, run, vault, actorId),
    );
    const runtime = articleProvider(
      database,
      actor,
      scope,
      vault,
      provider,
      read,
      run,
    );
    const { input, evidence, plan } = run;
    if (!evidence) {
      const sheet = await collectEvidence(input, runtime);
      return await access("spend.write", (tx) =>
        checkpoint(tx, {
          status: "queued",
          nextAt: new Date(),
          stage: "plan",
          step: "Reviewing the outline",
          evidence: sheet,
        }),
      );
    }
    if (!plan) {
      const outline = await planArticle(input, evidence, runtime);
      const signature = outlineSignature(
        outline.title,
        outline.sections.map((s) => s.heading),
        input.keyword,
      );
      return await access("spend.write", (tx) =>
        checkpoint(tx, {
          status: "queued",
          nextAt: new Date(),
          stage: "write",
          step: "Writing the article",
          plan: outline,
          signature,
        }),
      );
    }
    if (!run.draft) {
      const draft = await writeArticle(input, evidence, plan, runtime);
      return await access("spend.write", (tx) =>
        checkpoint(tx, {
          draft,
          stage: "verify",
          status: "queued",
          nextAt: new Date(),
          step: "Checking facts and editorial quality",
          context: {
            ...run.context,
            verification: {
              start: 1,
              manual: false,
              passes: 0,
              patches: 0,
              numeric: false,
            },
          },
          editorial: newHistory(plan, draft, new Date()),
        }),
      );
    }
    const ctx = await access("spend.read", (tx) =>
      reviewContext(tx, scope, run),
    );
    const reviewed = await reviewPass(run, ctx, runtime);
    if (reviewed.editorial.state === "checking")
      return await access("spend.write", (tx) =>
        checkpoint(tx, { ...reviewed, status: "queued", nextAt: new Date() }),
      );
    return await finish(run, { ...reviewed, status: "completed" });
  } catch (error) {
    if (error instanceof ArticlePark)
      return finish(run, {
        status: "parked",
        reason: error.message,
        unread: error.details?.unread ?? null,
      });
    const wait = error instanceof ArticleWait;
    const nextAt = wait ? (error.until ?? new Date()) : null;
    const status = wait
      ? "waiting"
      : error instanceof ArticlePaused
        ? "paused"
        : error instanceof ArticleUncertain
          ? "uncertain"
          : "failed";
    const reason =
      error instanceof WorkspaceError
        ? error.code
        : error instanceof ArticleWait ||
            error instanceof ArticleModelError ||
            error instanceof ArticlePaused ||
            error instanceof ArticleUncertain
          ? error.message
          : "The article could not finish. Check the last step before resuming.";
    if (status === "failed")
      console.error(
        "Article step failed",
        run.id,
        run.stage,
        error instanceof Error ? error.name : "unknown",
        error instanceof Error
          ? error.stack?.split("\n").find((l) => l.includes(" at "))
          : null,
      );
    const changed = await access("spend.write", (tx) =>
      checkpoint(tx, { status, nextAt, reason }),
    );
    return changed && !!nextAt && +nextAt <= Date.now() + 1000;
  }
}
