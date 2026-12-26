import { ongoing } from "./article-input";
import { articleRuns } from "./article-schema";
import { keywordMarkets } from "./keyword-schema";
import { auditEvents } from "./workspace-schema";
import { randomUUID } from "node:crypto";
import type {
  ContentCommand,
  ContentSuggestion,
  CurrentUser,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { spendingAccess } from "./provider-access";
import { matches, type ProviderScope } from "./provider-targets";
import { WorkspaceError, type Tx } from "./tenant";
import { siteProfiles } from "./site-schema";
import {
  contentIdeas as ideas,
  type Idea,
  type ContentSettings,
} from "./content-schema";
import { inventoryFor, titleFor, promoteReserve } from "./content-store";
import { contentState, present, type ContentState } from "./content-view";
import { matchesBlockedTopic, normalizeKeyword } from "./research-choices-math";
import { overlap } from "./content-order";
import { researchService } from "./research-service";
import { day } from "./keyword-rules";

export function changed(): never {
  throw new WorkspaceError(409, "CONTENT_CHANGED");
}
export function unavailable(): never {
  throw new WorkspaceError(409, "CONTENT_NOT_READY");
}
export async function saveContent(
  tx: Tx,
  state: ContentState,
  config: ContentSettings,
  next: Date | null,
) {
  const [saved] = await tx
    .update(siteProfiles)
    .set({ content: config, contentAt: next })
    .where(
      and(
        matches(state.scope, siteProfiles),
        eq(siteProfiles.url, config.site),
      ),
    )
    .returning({ id: siteProfiles.projectId });
  if (!saved) changed();
  if (config.pause || state.research.site?.content?.pause) {
    await tx
      .update(keywordMarkets)
      .set({ researchAt: config.pause ? null : state.now })
      .where(
        and(
          matches(state.scope, keywordMarkets),
          sql`${keywordMarkets.research}->>'enabled'='true'`,
        ),
      );
  }
}
export async function note(
  actor: CurrentUser,
  tx: Tx,
  scope: ProviderScope,
  subject: string,
) {
  await tx.insert(auditEvents).values({
    ...scope,
    actorId: actor.id,
    actorName: actor.name,
    action: "content.update",
    subject,
  });
}

export async function changeIdea(
  tx: Tx,
  state: ContentState,
  row: Idea,
  update: Partial<typeof ideas.$inferInsert>,
) {
  const [updated] = await tx
    .update(ideas)
    .set({ ...update, changedAt: state.now })
    .where(
      and(
        inventoryFor(state.scope, row.site),
        eq(ideas.id, row.id),
        eq(ideas.status, row.status),
      ),
    )
    .returning();
  if (!updated) changed();
  return updated;
}
export async function promote(tx: Tx, state: ContentState, rate: number) {
  return promoteReserve(
    tx,
    state.scope,
    state.config.site,
    state.displayed,
    rate,
    state.research.settings.blockedTopics ?? [],
    state.now,
  );
}
function normalized(raw: string) {
  const keyword = normalizeKeyword(raw.replace(/[?!.]+$/u, ""));
  if (keyword.length < 3 || keyword.length > 120)
    throw new WorkspaceError(400, "INVALID_INPUT");
  return keyword;
}
function existing(
  state: ContentState,
  id: string,
  keyword: string,
  source: Idea["source"],
) {
  const previous = state.displayed.find((i) => i.id === id);
  if (previous) {
    if (previous.keyword !== keyword || previous.source !== source) changed();
    return previous;
  }
  if (matchesBlockedTopic(keyword, state.research.settings.blockedTopics ?? []))
    throw new WorkspaceError(409, "TOPIC_BLOCKED");
  return state.displayed.find(
    (i) =>
      i.keyword === keyword && i.status !== "rejected" && i.status !== "failed",
  );
}
function ownerChecks(state: ContentState, keyword: string) {
  const { input } = state.research;
  if (
    !input ||
    !state.research.readiness.pages ||
    !state.research.authorization.models
  )
    unavailable();
  const recent = state.displayed.filter(
    (i) => i.source === "owner" && +i.createdAt >= +state.now - day,
  );
  if (recent.length >= 20) throw new WorkspaceError(429, "TOPIC_LIMIT");
  const pages = state.titles.concat(
    state.displayed
      .filter((i) =>
        ["approved", "parked", "scheduled", "review", "published"].includes(
          i.status,
        ),
      )
      .flatMap((i) => [i.keyword, i.title]),
  );
  if (pages.some((t) => overlap(t, keyword, input.profile.language) >= 0.6))
    throw new WorkspaceError(409, "TOPIC_DUPLICATE");
  return {
    owner: state.actor,
    authorization: input.authorization,
    request: randomUUID(),
  };
}
async function reorder(tx: Tx, state: ContentState, ids: string[]) {
  const valid = new Set(state.queue.map((row) => row.id));
  for (const id of ids) if (!valid.delete(id)) changed();
  const tail = state.queue
    .filter((row) => valid.has(row.id))
    .sort(
      (a, b) =>
        (a.position ?? Infinity) - (b.position ?? Infinity) ||
        +a.createdAt - +b.createdAt,
    );
  const order = [...ids, ...tail.map((row) => row.id)];
  await tx
    .update(ideas)
    .set({
      position: sql`array_position(array[${sql.join(
        order.map((id) => sql`${id}::uuid`),
        sql`,`,
      )}],${ideas.id})`,
      changedAt: state.now,
    })
    .where(
      and(
        inventoryFor(state.scope, state.config.site),
        eq(ideas.status, "approved"),
      ),
    );
}
export function contentService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string | undefined,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const load = (tx: Tx) =>
    contentState(tx, scope, actor.id, vault, new Date(), null);
  const dashboard = () =>
    access("reports.read", async (tx, role) =>
      present(tx, await load(tx), role === "owner"),
    );
  const log = (tx: Tx, text: string) => note(actor, tx, scope, text);
  const research = researchService(database, actor, scope, vault);
  async function suggest(raw: string, id: string, details: ContentSuggestion) {
    return access("spend.write", async (tx) => {
      const state = await load(tx);
      if (!state.research.site) unavailable();
      const keyword = normalized(raw);
      const found = existing(state, id, keyword, "agent");
      if (found) return { id: found.id, status: found.status, duplicate: true };
      if (state.displayed.filter((i) => i.status === "pending").length >= 500)
        throw new WorkspaceError(429, "TOPIC_LIMIT");
      const [added] = await tx
        .insert(ideas)
        .values({
          ...scope,
          ...details,
          id,
          site: state.config.site,
          keyword,
          source: "agent",
          status: "pending",
        })
        .onConflictDoNothing()
        .returning({ id: ideas.id, status: ideas.status });
      if (!added) changed();
      await log(tx, "Agent proposed “" + keyword + "” for review");
      return { ...added, duplicate: false };
    });
  }
  async function change(command: ContentCommand) {
    await access("spend.write", async (tx) => {
      const state = await load(tx);
      const { config, now, research: r, displayed } = state;
      const { site, input, settings, readiness } = r;
      if (!site) unavailable();
      const at = now.toISOString();
      const save = async (text: string) => {
        const checking = displayed.some((i) => i.status === "checking");
        await saveContent(
          tx,
          state,
          config,
          checking || (!config.pause && (config.enabled || config.check))
            ? now
            : null,
        );
        await log(tx, text);
      };
      const run = () => {
        if (!input || readiness.blockers.length) unavailable();
        config.owner = actor.id;
        config.authorization = input.authorization;
      };
      const pause = () => {
        config.pause = { rule: "manual", at, reason: "Paused by the owner." };
        config.check = null;
      };
      switch (command.action) {
        case "settings": {
          if (command.enabled) run();
          config.enabled = command.enabled;
          config.check = null;
          config.message = null;
          config.quietDays = command.quietDays;
          await research.scheduleIn(tx, {
            ...settings,
            articlesPerWeek: command.articlesPerWeek,
            enabled: command.refill,
          });
          if (!config.pause) await promote(tx, state, command.articlesPerWeek);
          return save(
            "Updated automation settings · " +
              command.articlesPerWeek +
              " per week",
          );
        }
        case "pause":
          if (config.pause) return;
          pause();
          return save("Paused content automation");
        case "resume":
          if (config.enabled) run();
          config.pause = null;
          config.resumedAt = at;
          config.message = null;
          return save("Resumed content automation");
        case "check":
          if (config.pause || config.check || state.active) changed();
          run();
          config.check = { id: randomUUID(), manual: true, refused: 0 };
          config.message = null;
          return save("Requested a schedule check");
        case "order":
          await reorder(tx, state, command.ids);
          return log(tx, "Changed queue order");
        case "suggest": {
          const keyword = normalized(command.keyword);
          const found = existing(state, command.id, keyword, "owner");
          if (found?.id === command.id) return;
          if (found) throw new WorkspaceError(409, "TOPIC_DUPLICATE");
          const verification = ownerChecks(state, keyword);
          const [added] = await tx
            .insert(ideas)
            .values({
              ...scope,
              site: site.url,
              keyword,
              title: titleFor(keyword),
              id: command.id,
              status: "checking",
              source: "owner",
              verification,
            })
            .onConflictDoNothing()
            .returning({ id: ideas.id });
          if (!added) changed();
          await saveContent(tx, state, config, now);
          return log(tx, "Requested a topic check for “" + keyword + "”");
        }
      }
      if (!("id" in command)) changed();
      const row = displayed.find((i) => i.id === command.id);
      if (!row) changed();
      const action = command.action;
      const message = (verb: string) => verb + " “" + row.keyword + "”";
      if (
        action === "retry" &&
        row.status === "failed" &&
        row.source === "owner"
      ) {
        if (
          displayed.some(
            (i) =>
              i.id !== row.id &&
              i.keyword === row.keyword &&
              i.status !== "rejected" &&
              i.status !== "failed",
          )
        )
          changed();
        if (matchesBlockedTopic(row.keyword, settings.blockedTopics ?? []))
          throw new WorkspaceError(409, "TOPIC_BLOCKED");
        const verification = ownerChecks(state, row.keyword);
        await changeIdea(tx, state, row, {
          status: "checking",
          verification,
          reason: null,
        });
        await saveContent(tx, state, config, now);
        return log(tx, message("Retried"));
      }
      if (action === "front" && row.status === "approved") {
        const position =
          Math.min(1, ...state.queue.map((i) => i.position ?? 1)) - 1;
        await changeIdea(tx, state, row, { position });
        return log(tx, message("Moved to front"));
      }
      if (action === "release" && row.status === "scheduled") {
        const [writing] = await tx
          .select({ id: articleRuns.id })
          .from(articleRuns)
          .where(ongoing(scope));
        if (writing) throw new WorkspaceError(409, "ARTICLE_ACTIVE");
        await changeIdea(tx, state, row, {
          status: "approved",
          startedAt: null,
          reason: null,
        });
        pause();
        config.earliest = null;
        return save(message("Released and paused scheduling for"));
      }
      if (
        (action === "approve" && row.status === "pending") ||
        (action === "restore" && row.status === "parked")
      ) {
        if (matchesBlockedTopic(row.keyword, settings.blockedTopics ?? []))
          throw new WorkspaceError(409, "TOPIC_BLOCKED");
        await changeIdea(tx, state, row, {
          status: "approved",
          reason: null,
          position: null,
        });
        config.message = null;
        return save(message(action === "restore" ? "Restored" : "Approved"));
      }
      const park = action === "park" && row.status === "approved";
      const dismiss =
        action === "dismiss" &&
        ["approved", "pending", "parked", "failed"].includes(row.status);
      if (!park && !dismiss) changed();
      await changeIdea(tx, state, row, {
        status: park ? "parked" : "rejected",
        reason: park ? "Set aside by the owner." : "Dismissed by the owner.",
        position: null,
      });
      if (!config.pause && row.status === "approved")
        await promote(tx, await load(tx), settings.articlesPerWeek);
      return save(message(park ? "Parked" : "Dismissed"));
    });
    return dashboard();
  }
  return { dashboard, suggest, change };
}
