import { enqueueArticle } from "./article-input";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  candidateTask,
  type CurrentUser,
  type SetupRepository,
  type SetupGithubStatus,
} from "@repo/contracts";
import type { Database } from "./index";
import { type KeywordProvider } from "./keyword-store";
import { requestId } from "./research-provider";

import { modelExecution } from "./model-execution";
import { setupActor } from "./setup";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { WorkspaceError, type Tx } from "./tenant";
import { ownerMeasurements } from "./content-verification";
import { type ZeroCheck, zeroCheck } from "./content-health";
import { asDate, contentState, type ContentState } from "./content-view";
import {
  changeIdea,
  changed,
  note,
  promote,
  saveContent,
} from "./content-service";
import { matchesBlockedTopic, readJudgment } from "./research-choices";
import { day } from "./keyword-rules";
import { nearTitles, pickResult, pickTask } from "./content-order";
import { contentIdeas, type Idea } from "./content-schema";
import { siteProfiles } from "./site-schema";

export async function dueContentProjects(database: Database) {
  const { rows } = await database.db.execute<{ projectId: string }>(
    sql`select "projectId" from pedicule.content_due(null)`,
  );
  return rows.map((r) => r.projectId);
}
export type ContentSource = {
  check: (repo: SetupRepository) => Promise<SetupGithubStatus>;
  confirm: (
    actor: CurrentUser,
    scope: ProviderScope,
    check: ZeroCheck,
  ) => Promise<boolean>;
};
type Pass = {
  state: ContentState;
  row: Idea;
  kind: "owner" | "pick";
  request: string;
};
function nextCheck(state: ContentState) {
  const { now, config, timing } = state;
  if (!config.enabled || config.pause) return null;
  const delay =
    timing.nextAt && +timing.nextAt > +now ? +timing.nextAt : +now + day / 4;
  return new Date(Math.min(delay, +now + day / 4));
}
async function pauseForHealth(tx: Tx, actor: CurrentUser, state: ContentState) {
  const { alarm, scope, config, now } = state;
  if (!alarm || config.pause) return;
  config.pause = { ...alarm, at: now.toISOString() };
  config.check = null;
  if (
    !config.alerts[alarm.rule] ||
    Date.parse(config.alerts[alarm.rule]!) <= +now - 28 * day
  ) {
    config.alerts[alarm.rule] = now.toISOString();
    await note(actor, tx, scope, "Paused content automation. " + alarm.reason);
  }
}
async function confirmHealth(
  initial: ContentState,
  actor: CurrentUser,
  source: ContentSource,
) {
  const scope = initial.scope;
  const zero = zeroCheck(
    initial.observations,
    initial.now,
    asDate(initial.config.resumedAt),
  );
  if (
    zero &&
    !initial.config.pause &&
    (await source.confirm(actor, scope, zero).catch(() => false))
  )
    return zero;
  return null;
}
export async function holdResearch(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string,
  source: ContentSource,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const state = await access("spend.read", (tx) =>
    contentState(tx, scope, actor.id, vault, new Date(), null),
  );
  if (state.config.pause) return true;
  const confirmed = await confirmHealth(state, actor, source);
  if (!confirmed && !state.alarm) return false;
  return access("spend.write", async (tx) => {
    const latest = await contentState(
      tx,
      scope,
      actor.id,
      vault,
      new Date(),
      confirmed,
    );
    if (!latest.alarm || !latest.research.site) return false;
    await pauseForHealth(tx, actor, latest);
    await saveContent(
      tx,
      latest,
      latest.config,
      latest.research.site.contentAt,
    );
    return true;
  });
}
export async function runContentJob(
  database: Database,
  vault: string,
  projectId: string,
  provider: KeywordProvider,
  source: ContentSource,
) {
  const { rows } = await database.db.execute<
    ProviderScope & { actorId: string }
  >(sql`select * from pedicule.content_due(${projectId})`);
  const entry = rows[0];
  if (!entry) return false;
  const scope = { projectId, workspaceId: entry.workspaceId };
  const requester = await setupActor(database, entry.actorId);
  if (!requester) return false;
  const actor = requester;
  const access = spendingAccess(database, actor, scope.workspaceId, projectId);
  let confirmed: ZeroCheck | null = null;
  const stateIn = (tx: Tx) =>
    contentState(tx, scope, actor.id, vault, new Date(), confirmed);
  const initial = await access("spend.read", stateIn);
  confirmed = await confirmHealth(initial, actor, source);
  const lease = new Date(Date.now() + 300000);
  const job = await access("spend.write", async (tx): Promise<Pass | null> => {
    let state = await stateIn(tx);
    const {
      research: { site, settings },
      now,
    } = state;
    if (
      !site ||
      site.url !== site.content?.site ||
      site.content.owner !== actor.id
    ) {
      const reason =
        "Website verification or ownership changed. Review setup before retrying.";
      await tx
        .update(contentIdeas)
        .set({ status: "failed", verification: null, reason, changedAt: now })
        .where(
          and(
            matches(scope, contentIdeas),
            eq(contentIdeas.status, "checking"),
          ),
        );
      await tx
        .update(siteProfiles)
        .set({
          content:
            site?.content?.site === site?.url && site?.content
              ? {
                  ...site.content,
                  enabled: false,
                  check: null,
                  message: reason,
                }
              : null,
          contentAt: null,
        })
        .where(matches(scope, siteProfiles));
      return null;
    }
    if (!site.contentAt || site.contentAt > now) return null;
    await pauseForHealth(tx, actor, state);
    const owner = [...state.displayed]
      .reverse()
      .find((i) => i.status === "checking");
    if (owner?.verification) {
      await saveContent(tx, state, state.config, lease);
      return {
        state,
        row: owner,
        kind: "owner",
        request: owner.verification.request,
      };
    }
    const finish = async (message: string | null) => {
      const config = state.config;
      config.message = message;
      config.check = null;
      await saveContent(tx, state, config, nextCheck(state));
      return null;
    };
    if (state.config.pause) return finish(null);
    const count = await promote(tx, state, settings.articlesPerWeek);
    if (count) {
      await note(actor, tx, scope, "Promoted " + count + " reserve ideas");
      state = await stateIn(tx);
    }
    const { config, timing, research } = state;
    if (!config.enabled && !config.check) return finish(null);
    if (research.readiness.blockers.length || !research.input)
      return finish(
        research.readiness.blockers[0] ?? "Complete website setup.",
      );
    if (config.authorization !== research.input.authorization) {
      config.enabled = false;
      return finish(
        "Provider access changed. Confirm automation settings again.",
      );
    }
    if (!timing.canStart) return finish(timing.hold);
    const check = config.check ?? {
      id: randomUUID(),
      manual: false,
      refused: 0,
    };
    const row = state.first;
    if (!row) return finish("No approved topics are available.");
    config.check = check;
    await saveContent(tx, state, config, lease);
    return { state, row, kind: "pick", request: check.id };
  });
  if (!job) return false;
  const { state, row, kind, request } = job;
  const { input, site } = state.research;
  const isOwner = kind === "owner";
  const permitted = (fresh: ContentState) => {
    const { config, research: r } = fresh;
    if (
      !r.input ||
      r.site?.url !== row.site ||
      r.site.contentAt?.getTime() !== +lease ||
      config.owner !== actor.id
    )
      return false;
    if (isOwner)
      return (
        row.verification?.owner === actor.id &&
        row.verification.authorization === r.input.authorization &&
        !matchesBlockedTopic(row.keyword, r.settings.blockedTopics ?? []) &&
        fresh.displayed.some(
          (i) =>
            i.id === row.id &&
            i.status === "checking" &&
            i.verification?.request === request,
        )
      );
    return (
      config.check?.id === request &&
      config.authorization === r.input.authorization &&
      !r.readiness.blockers.length &&
      fresh.timing.canStart &&
      fresh.first?.id === row.id
    );
  };
  const guard = async (tx: Tx) => {
    const fresh = await stateIn(tx);
    if (
      !permitted(fresh) ||
      JSON.stringify(fresh.research.input?.profile) !==
        JSON.stringify(input?.profile) ||
      JSON.stringify(fresh.titles) !== JSON.stringify(state.titles)
    )
      changed();
  };
  let uncertain = false;
  async function finishReview(
    reason: string | null,
    verdict: {
      intent: string | null;
      fit: number | null;
      volume: number | null;
      difficulty: number | null;
    } | null,
  ) {
    return access("spend.write", async (tx) => {
      const fresh = await stateIn(tx);
      const { now, config, research: r } = fresh;
      if (r.site?.contentAt?.getTime() !== +lease) return false;
      await pauseForHealth(tx, actor, fresh);
      const valid =
        permitted(fresh) &&
        JSON.stringify(fresh.research.input?.profile) ===
          JSON.stringify(input?.profile) &&
        JSON.stringify(fresh.titles) === JSON.stringify(state.titles) &&
        fresh.checks.get(row.id) === state.checks.get(row.id);
      const failure = uncertain
        ? "The provider could not confirm this review. Check usage before retrying."
        : !valid
          ? "The site or queue changed. Review the current configuration."
          : !verdict && !reason
            ? "The topic review did not finish. Check provider access."
            : null;
      let message: string;
      if (isOwner) {
        const status = failure ? "failed" : reason ? "rejected" : "approved";
        await changeIdea(tx, fresh, row, {
          status,
          reason: failure ?? reason,
          ...(valid && verdict),
          verification: null,
        });
        message = failure ?? reason ?? "Approved owner topic";
      } else if (failure) {
        if (uncertain)
          config.pause = {
            at: now.toISOString(),
            rule: "uncertain",
            reason: failure,
          };
        config.check = null;
        message = failure;
      } else if (reason) {
        await changeIdea(tx, fresh, row, {
          status: "parked",
          position: null,
          reason,
        });
        message = reason;
        if (config.check && ++config.check.refused >= 4) config.check = null;
      } else {
        await enqueueArticle(
          tx,
          fresh,
          { ...row, status: "scheduled", intent: verdict!.intent },
          null,
        );
        await changeIdea(tx, fresh, row, {
          status: "scheduled",
          startedAt: now,
          intent: verdict!.intent,
          reason: null,
        });
        config.check = null;
        config.earliest = fresh.timing.nextAfter?.toISOString() ?? null;
        message = "Scheduled for evidence collection";
      }
      config.message = message;
      const more =
        !!config.check ||
        fresh.displayed.some(
          (i) => i.status === "checking" && i.id !== row.id,
        ) ||
        (isOwner && config.enabled && !config.pause);
      await saveContent(tx, fresh, config, more ? now : nextCheck(fresh));
      await note(actor, tx, scope, message + " · " + row.keyword);
      return more;
    });
  }
  if (
    !input ||
    !site ||
    !permitted({
      ...state,
      research: { ...state.research, site: { ...site, contentAt: lease } },
    })
  )
    return finishReview(null, null);
  const blocked = state.checks.get(row.id);
  if (blocked) return finishReview(blocked, null);
  const repo = site.setup?.repository;
  if (
    !isOwner &&
    (!repo || (await source.check(repo).catch(() => "unavailable")) !== "ready")
  )
    return finishReview(null, null);
  const profile = input.profile;
  const titles = nearTitles(row.keyword, profile.language, state.titles);
  const task = isOwner
    ? candidateTask(profile, [{ keyword: row.keyword, volume: null, kd: null }])
    : pickTask(row.keyword, profile, titles);
  const key = requestId(request, row.id);
  async function later() {
    const wake = new Date(Date.now() + 10000);
    await access("spend.write", (tx) =>
      tx
        .update(siteProfiles)
        .set({ contentAt: wake })
        .where(
          and(matches(scope, siteProfiles), eq(siteProfiles.contentAt, lease)),
        ),
    );
    return true;
  }
  try {
    const result = await modelExecution(
      database,
      actor,
      scope,
      vault,
    ).guardedRun("judge", task, key, guard);
    if (result.status === "running") return later();
    uncertain = result.status === "uncertain";
    const answers = result.attempts.at(-1)?.answers;
    if (result.status !== "completed" || !answers)
      return finishReview(null, null);
    if (!isOwner) {
      const verdict = pickResult(answers, titles);
      return finishReview(verdict.reason, {
        intent: verdict.intent,
        fit: row.fit,
        volume: row.volume,
        difficulty: row.difficulty,
      });
    }
    const { fit, intent } = readJudgment(answers, 0);
    if (fit < 0.7)
      return finishReview("Outside the website’s audience.", {
        fit,
        intent,
        volume: null,
        difficulty: null,
      });
    const metrics = await ownerMeasurements({
      database,
      actor,
      scope,
      vault,
      provider,
      row,
      market: input.market,
      guard,
    });
    if (!metrics) return later();
    return finishReview(null, { ...metrics, fit, intent });
  } catch (error) {
    if (
      error instanceof WorkspaceError &&
      error.code === "REQUEST_CONFLICT" &&
      Date.now() - +row.changedAt < day / 24
    )
      return later();
    return finishReview(null, null);
  }
}
