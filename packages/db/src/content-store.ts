import type { ResearchCandidate } from "@repo/contracts";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { matches, type ProviderScope } from "./provider-targets";
import { contentIdeas as ideas } from "./content-schema";
import type { ResearchRun } from "./research-schema";
import type { Tx } from "./tenant";
import { siteProfiles } from "./site-schema";
import { normalizeKeyword } from "./research-choices-math";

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
export async function recordResearchIdeas(
  tx: Tx,
  run: ResearchRun,
  candidates: ResearchCandidate[],
) {
  if (run.request.shadow) return;
  const { workspaceId, projectId, createdAt } = run;
  const site = run.input.profile.url;
  const rows = candidates.flatMap((c) => {
    if (
      c.status !== "pending" &&
      c.status !== "approved" &&
      !(c.source === "discovery" && c.status === "rejected")
    )
      return [];
    const keyword = normalizeKeyword(c.keyword);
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
  if (!rows.length) return;
  await tx.insert(ideas).values(rows).onConflictDoNothing();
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
