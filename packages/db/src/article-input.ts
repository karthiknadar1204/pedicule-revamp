import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gte, isNotNull, notInArray, sql } from "drizzle-orm";
import type { ArticleSubmission, WriterSettings } from "@repo/contracts";
import { executionPlan } from "./automation";
import type { ContentState } from "./content-view";
import type { Idea } from "./content-schema";
import { matchesBlockedTopic } from "./research-choices-math";
import { researchSite } from "./research-site";
import { matches, type ProviderScope } from "./provider-targets";
import { articleRuns as runs } from "./article-schema";
import { day } from "./keyword-rules";
import { WorkspaceError, type Tx } from "./tenant";

export const defaultWriter: WriterSettings = {
  mode: "immediate",
  requireSources: true,
  latinSlugs: false,
  internalLinks: true,
  delegate: ["writer"],
};
export function ongoing(scope: ProviderScope) {
  return and(
    matches(scope, runs),
    notInArray(runs.status, ["completed", "cancelled", "parked"]),
  );
}
export async function articleAuthorization(
  tx: Tx,
  scope: ProviderScope,
  base: string,
) {
  const plans = [];
  for (const role of [
    "extractor",
    "planner",
    "writer",
    "illustrator",
    "patcher",
  ] as const)
    plans.push(await executionPlan(tx, scope, role));
  return createHash("sha256")
    .update(JSON.stringify([base, ...plans]))
    .digest("hex");
}
export function draftOutline(markdown: string) {
  const body = markdown.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, "");
  return {
    opening:
      body
        .split("\n")
        .find((line) => line.trim() && !line.startsWith("#"))
        ?.slice(0, 120) ?? "",
    headings: [...body.matchAll(/^##[ \t]+(.+)$/gm)].map((m) => m[1]!.trim()),
  };
}

export async function enqueueArticle(
  tx: Tx,
  state: ContentState,
  idea: Idea,
  destination: string | null | ArticleSubmission,
) {
  const submission =
    typeof destination === "object" && destination !== null
      ? destination
      : null;
  const target = typeof destination === "string" ? destination : null;
  const { scope, config, research, actor, now } = state;
  const { current, prefs, profile } = await researchSite(tx, scope);
  const { input } = research;
  if (
    !input ||
    !current?.snapshot ||
    !prefs ||
    !profile ||
    config.pause ||
    state.alarm ||
    matchesBlockedTopic(idea.keyword, input.profile.blockedTopics) ||
    !["approved", "scheduled", "review"].includes(idea.status) ||
    idea.site !== input.profile.url
  )
    throw new WorkspaceError(409, "CONTENT_NOT_READY");
  const pages = current.snapshot.pages;
  if (
    (target !== null && !pages.some((p) => p.url === target)) ||
    (!target && !submission && idea.status === "approved")
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const [active] = await tx
    .select({ id: runs.id })
    .from(runs)
    .where(ongoing(scope));
  if (active) throw new WorkspaceError(409, "CONTENT_CHANGED");
  const same = and(
    matches(scope, runs),
    sql`${runs.input}#>>'{profile,url}'=${idea.site}`,
  );
  const recent = await tx
    .select({
      title: sql<string>`${runs.plan}->>'title'`,
      slug: sql<string>`${runs.plan}->>'slug'`,
      archetype: sql<string>`${runs.plan}->>'archetype'`,
      keyword: sql<string>`${runs.input}->>'keyword'`,
      markdown: sql<
        string | null
      >`case when row_number() over (order by ${runs.createdAt} desc) <= 20 then ${runs.draft}->>'markdown' end`,
      hue: sql<string>`${runs.draft}#>>'{cover,hue}'`,
    })
    .from(runs)
    .where(
      and(
        same,
        eq(runs.status, "completed"),
        sql`${runs.ideaId}<>${idea.id} and (${runs.editorial}->>'state') is distinct from 'discarded'`,
      ),
    )
    .orderBy(desc(runs.createdAt))
    .limit(1000);
  const prior = recent.map(
    ({ title, slug, keyword, archetype, markdown, hue }) => ({
      title,
      slug,
      keyword,
      archetype,
      hue: hue ?? "",
      ...draftOutline(markdown ?? ""),
    }),
  );
  const { rows } = await tx.execute<{ signature: string[] }>(
    sql`select * from pedicule.article_signatures(${scope.workspaceId},${scope.projectId},${idea.keyword},${input.market.country},${input.market.language})`,
  );
  const [cache] = await tx
    .select({ sheet: runs.evidence })
    .from(runs)
    .where(
      and(
        same,
        sql`${runs.input}->>'keyword'=${idea.keyword} and ${runs.input} ->'market'=${JSON.stringify(input.market)}::jsonb`,
        gte(runs.createdAt, new Date(+now - 45 * day)),
        isNotNull(runs.evidence),
      ),
    )
    .orderBy(desc(runs.createdAt))
    .limit(1);
  const id = randomUUID();
  const settings = config.writer ?? defaultWriter;
  const min = Number(process.env.WRITER_MIN_FACTS);
  const authorization = await articleAuthorization(
    tx,
    scope,
    input.authorization,
  );
  await tx.insert(runs).values({
    ...scope,
    id,
    ideaId: idea.id,
    requesterId: actor,
    context: {
      settings,
      authorization,
      check: config.check,
      previous: idea.status as "approved" | "scheduled" | "review",
      earliest: config.earliest,
    },
    input: {
      runId: id,
      keyword: idea.keyword,
      intent: idea.intent ?? "",
      selection: {
        suggestedTitle: idea.title,
        rationale: idea.rationale,
        cluster: idea.cluster,
      },
      profile: input.profile,
      history: input.history,
      pages,
      market: input.market,
      now: now.toISOString(),
      requireSources: settings.requireSources,
      minFacts: Number.isSafeInteger(min) && min > 0 ? min : 10,
      target,
      instructions: prefs.houseRules,
      style: profile.writingStyle,
      tone: profile.writingStyle,
      ownerFacts: prefs.ownerFacts,
      internalLinks: settings.internalLinks,
      colors: current.snapshot.design.colors,
      prior,
      crossSite: rows.map((r) => r.signature),
      disabledBlocks: prefs.disabledBlocks,
      disabledArchetypes: prefs.disabledTypes,
      latinSlugs: settings.latinSlugs,
      cachedSheet: submission ? null : (cache?.sheet ?? null),
      ...(submission ? { submission } : {}),
    },
    status: "queued",
    stage: "research",
    step: "Collecting evidence",
    nextAt: now,
    memo: {},
  });
  return id;
}
