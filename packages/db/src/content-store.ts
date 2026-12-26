import type { ResearchCandidate } from "@repo/contracts";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { matches, type ProviderScope } from "./provider-targets";
import { contentIdeas as ideas, type Idea } from "./content-schema";
import type { ResearchRun } from "./research-schema";
import type { Tx } from "./tenant";
import { siteProfiles } from "./site-schema";
import { researchSite } from "./research-site";
import { reserveFor } from "./content-order";
import { matchesBlockedTopic, normalizeKeyword } from "./research-choices-math";

export const titleFor = (topic: string) =>
  topic.charAt(0).toUpperCase() + topic.slice(1);
export function inventoryFor(scope: ProviderScope, site: string) {
  return and(matches(scope, ideas), eq(ideas.site, site));
}
export async function readIdeas(tx: Tx, scope: ProviderScope, site: string) {
  return tx
    .select()
    .from(ideas)
    .where(inventoryFor(scope, site))
    .orderBy(desc(ideas.createdAt), asc(ideas.rank), asc(ideas.id));
}
export async function promoteReserve(
  tx: Tx,
  scope: ProviderScope,
  site: string,
  inventory: Idea[],
  rate: number,
  blockedTopics: string[],
  now: Date,
) {
  const rows = reserveFor(
    inventory.filter(
      (row) =>
        row.status !== "pending" ||
        !matchesBlockedTopic(row.keyword, blockedTopics),
    ),
    rate,
  );
  if (!rows.length) return 0;
  const updated = await tx
    .update(ideas)
    .set({ status: "approved", changedAt: now })
    .where(
      and(
        inventoryFor(scope, site),
        eq(ideas.status, "pending"),
        inArray(
          ideas.id,
          rows.map((i) => i.id),
        ),
      ),
    )
    .returning({ id: ideas.id });
  return updated.length;
}
export async function recordResearchIdeas(
  tx: Tx,
  run: ResearchRun,
  candidates: ResearchCandidate[],
) {
  if (run.request.shadow) return;
  const { workspaceId, projectId, createdAt } = run;
  const site = run.input.profile.url;
  const {
    site: current,
    market,
    stored,
    profile,
  } = await researchSite(tx, run);
  if (
    !current ||
    current.url !== site ||
    !profile ||
    market.country !== run.input.market.country ||
    market.language !== run.input.market.language
  )
    return;
  const settings = stored?.research;
  if (
    run.request.scheduled &&
    (!settings?.enabled ||
      current.content?.pause ||
      settings.authorization !== run.input.authorization)
  )
    return;
  const blocked = settings?.blockedTopics ?? [];
  const rows = candidates.flatMap((c) => {
    if (
      c.status !== "pending" &&
      c.status !== "approved" &&
      !(c.source === "discovery" && c.status === "rejected")
    )
      return [];
    const keyword = normalizeKeyword(c.keyword);
    if (matchesBlockedTopic(keyword, blocked)) return [];
    return [
      {
        workspaceId,
        projectId,
        site,
        runId: run.id,
        source: c.source,
        keyword,
        title: titleFor(keyword),
        status: c.status,
        createdAt,
        rationale: c.reason,
        volume: c.volume,
        difficulty: c.difficulty,
        fit: c.fit,
        intent: c.intent,
        cluster: c.cluster,
        rank: c.rank,
      },
    ];
  });
  if (rows.length) await tx.insert(ideas).values(rows).onConflictDoNothing();
  if (current.content?.pause) return;
  await promoteReserve(
    tx,
    run,
    site,
    await readIdeas(tx, run, site),
    settings?.articlesPerWeek ?? run.input.articlesPerWeek,
    blocked,
    new Date(),
  );
  if (!current.content?.enabled || current.content.check) return;
  await tx
    .update(siteProfiles)
    .set({ contentAt: new Date() })
    .where(
      and(
        matches(run, siteProfiles),
        eq(siteProfiles.url, site),
        sql`${siteProfiles.content}->>'enabled'='true' and ${siteProfiles.content}->>'pause' is null`,
      ),
    );
}
