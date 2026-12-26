import { holdResearch, type ContentSource } from "./content-jobs";
import { recordResearchIdeas } from "./content-store";
import { and, eq, lte, sql } from "drizzle-orm";
import type { Database } from "./index";
import type { KeywordProvider } from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import { researchInput } from "./research-input";
import { researchRuns as runs } from "./research-schema";
import { researchService } from "./research-service";
import { researchProvider } from "./research-provider";
import { ResearchPaused } from "./research-pause";
import { decideResearch } from "./research-decisions";
import { prioritize } from "./research-signals";

import { setupActor, setupService } from "./setup";
import { spendingAccess } from "./provider-access";

export async function dueResearchProjects(database: Database) {
  const { rows } = await database.db.execute<{ projectId: string }>(
    sql`select "projectId" from pedicule.research_due(null)`,
  );
  return rows.map((r) => r.projectId);
}
export async function runResearchJob(
  database: Database,
  vault: string,
  projectId: string,
  provider: KeywordProvider,
  source: ContentSource,
) {
  const { rows } = await database.db.execute<
    ProviderScope & { actorId: string }
  >(sql`select * from pedicule.research_due(${projectId})`);
  const entry = rows[0];
  if (!entry) return false;
  const { workspaceId, actorId } = entry;
  const scope = { workspaceId, projectId };
  const actor = await setupActor(database, actorId);
  if (!actor) return false;
  const access = spendingAccess(database, actor, workspaceId, projectId);
  await researchService(database, actor, scope, vault).due();
  const match = matches(scope, runs);
  const lease = new Date(Date.now() + 300000);
  const run = await access("spend.write", async (tx) => {
    const [row] = await tx
      .select()
      .from(runs)
      .where(and(match, lte(runs.nextAt, new Date())))
      .for("update");
    if (!row) return;
    const { input, site, readiness, settings } = await researchInput(
      tx,
      scope,
      actorId,
      vault,
      new Date(),
    );
    const blocked = row.request.shadow
      ? readiness.comparisonBlockers
      : readiness.blockers;
    const where = and(match, eq(runs.id, row.id));
    if (
      !input ||
      blocked.length ||
      actorId !== row.requesterId ||
      input.profile.url !== row.input.profile.url ||
      input.authorization !== row.input.authorization ||
      JSON.stringify(input.profile.blockedTopics) !==
        JSON.stringify(row.input.profile.blockedTopics) ||
      input.market.country !== row.input.market.country ||
      input.market.language !== row.input.market.language ||
      (row.request.scheduled && (!settings.enabled || site?.content?.pause))
    ) {
      const [failed] = await tx
        .update(runs)
        .set({
          status: "failed",
          nextAt: null,
          finishedAt: new Date(),
          step: null,
          reason:
            blocked[0] ??
            "Research settings changed. Review the project before starting again.",
        })
        .where(where)
        .returning();
      if (failed?.result)
        await recordResearchIdeas(tx, failed, failed.result.candidates);
      return;
    }
    const [claimed] = await tx
      .update(runs)
      .set({
        status: "running",
        nextAt: lease,
        step: "Reviewing Search Console demand",
      })
      .where(where)
      .returning();
    return claimed;
  });
  if (!run) return false;
  const where = and(match, eq(runs.id, run.id), eq(runs.nextAt, lease));
  async function fail(reason: string) {
    await access("spend.write", async (tx) => {
      const [failed] = await tx
        .update(runs)
        .set({
          status: "failed",
          reason,
          step: null,
          nextAt: null,
          finishedAt: new Date(),
        })
        .where(where)
        .returning();
      if (failed?.result)
        await recordResearchIdeas(tx, failed, failed.result.candidates);
    });
    return false;
  }
  if (
    run.request.scheduled &&
    (await holdResearch(database, actor, scope, vault, source))
  )
    return fail("Content automation is paused.");
  if (!run.request.shadow) {
    const { setup } = await setupService(database, actor, scope).current();
    const repo = setup.repository;
    if (!repo || (await source.check(repo)) !== "ready") {
      return fail(
        "Recheck the GitHub repository and its write access before research.",
      );
    }
  }
  let outcome;
  try {
    outcome = await decideResearch(
      run,
      researchProvider(database, actor, scope, vault, provider, run),
    );
  } catch (error) {
    if (error instanceof ResearchPaused) {
      await access("spend.write", (tx) =>
        tx.update(runs).set({ nextAt: new Date() }).where(where),
      );
      return true;
    }
    const reason =
      error instanceof Error &&
      error.message.startsWith("All initial suggestions failed")
        ? "The keyword provider returned no usable responses. Review the receipts."
        : "Research stopped before qualification finished. Review the provider receipts.";
    return fail(reason);
  }
  await access("spend.write", async (tx) => {
    if (outcome.result)
      outcome.result.candidates = await prioritize(
        tx,
        scope,
        outcome.result.candidates,
      );
    const [saved] = await tx
      .update(runs)
      .set({ ...outcome, step: null, nextAt: null, finishedAt: new Date() })
      .where(where)
      .returning({ id: runs.id });
    if (saved && outcome.result)
      await recordResearchIdeas(tx, run, outcome.result.candidates);
  });
  return false;
}
