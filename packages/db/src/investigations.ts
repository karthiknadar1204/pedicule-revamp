import {
  pageAuditInput,
  resourceId,
  sourceInvestigation,
  type CurrentUser,
  type InspectSource,
  type ReviewSource,
  type SourceVersion,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { pageInventory } from "./page-inventory";
import { pages, sourceReviews } from "./page-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { products, type siteProfiles } from "./site-schema";
import { sourceData } from "./source-report";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";

function validReview(
  { audit }: SourceVersion,
  { decision, evidence }: ReviewSource,
) {
  if (decision === "verified_omission")
    return audit.articleStatus === decision && audit.status === "ready";
  if (decision !== "included" && decision !== "correction") return true;
  if (
    audit.articleStatus === decision &&
    audit.articleEvidence.includes(evidence)
  )
    return true;
  return audit.status === "ready" && audit.excerpt?.includes(evidence);
}

export async function enqueueInspection(
  tx: Tx,
  scope: ProviderScope,
  site: typeof siteProfiles.$inferSelect,
  snapshotId: string,
  input: InspectSource,
  owned: boolean,
) {
  const { workspaceId, projectId } = scope;
  const offerings = await tx
    .select({ name: products.name })
    .from(products)
    .where(matches(scope, products));
  const config = pageAuditInput.parse({
    url: input.url,
    owned,
    company: site.company,
    products: offerings.map((o) => o.name),
    ...site.brandNames,
  });
  const [record] = await tx
    .select({ id: pages.id })
    .from(pages)
    .where(and(matches(scope, pages), eq(pages.url, input.url)));
  const { rows } = await tx.execute<{ result: string }>(sql`
    select pedicule.queue_page(${workspaceId},${projectId},${required(record).id},${snapshotId},
      ${input.market},${JSON.stringify(config)}::jsonb,${input.requestKey}) as result
  `);
  const result = required(rows[0]).result;
  if (result === "limited") throw new WorkspaceError(429, "INSPECTION_LIMIT");
  if (result === "forbidden") throw new WorkspaceError(403, "FORBIDDEN");
  if (result === "unknown") throw new WorkspaceError(404, "NOT_FOUND");
  if (result === "pending" || result === "conflict")
    throw new WorkspaceError(409, "INSPECTION_CONFLICT");
  return resourceId.parse(result);
}

export function investigationService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const scope = { workspaceId, projectId };
  const { scoped } = tenant(database, actor);

  async function load(tx: Tx, snapshotId: string) {
    const report = await sourceData(tx, scope, snapshotId);
    return { report, ...(await pageInventory(tx, scope, report)) };
  }

  function get(snapshotId: string) {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      const { report, inventory, company, market, boundary } = await load(
        tx,
        snapshotId,
      );
      return sourceInvestigation.parse({
        report,
        inventory: [...inventory.values()],
        company,
        market,
        boundary,
      });
    });
  }

  function inspect(snapshotId: string, input: InspectSource) {
    return scoped(workspaceId, projectId, "write", async (tx, role) => {
      authorize(role, "sites.manage");
      const { site, inventory, saved } = await load(tx, snapshotId);
      if (!site?.reviewed) throw new WorkspaceError(409, "PROFILE_REQUIRED");
      const page = required(inventory.get(input.url));
      if (!page.markets.includes(input.market))
        throw new WorkspaceError(400, "INVALID_MARKET");
      const existing = new Set(saved.map((p) => p.url));
      const additions = [...inventory.values()].filter(
        (p) => !existing.has(p.url) && (p.owned || p.url === page.url),
      );
      for (let i = 0; i < additions.length; i += 500) {
        await tx
          .insert(pages)
          .values(
            additions.slice(i, i + 500).map(({ url, firstSeen, origins }) => ({
              ...scope,
              url,
              firstSeen: new Date(firstSeen),
              origins,
            })),
          )
          .onConflictDoNothing();
      }
      const id = await enqueueInspection(
        tx,
        scope,
        site,
        snapshotId,
        input,
        page.owned,
      );
      return { id };
    });
  }

  function review(snapshotId: string, input: ReviewSource) {
    return scoped(workspaceId, projectId, "write", async (tx, role) => {
      authorize(role, "sites.manage");
      const { site, inventory } = await load(tx, snapshotId);
      if (!site?.reviewed) throw new WorkspaceError(409, "PROFILE_REQUIRED");
      const page = required(
        [...inventory.values()].find((p) =>
          p.versions.some((v) => v.id === input.versionId),
        ),
      );
      const version = required(
        page.versions.find((v) => v.id === input.versionId),
      );
      if (page.owned || !validReview(version, input))
        throw new WorkspaceError(400, "INVALID_EVIDENCE");
      await tx.insert(sourceReviews).values({
        ...scope,
        ...input,
        actorId: actor.id,
        actorName: actor.name,
      });
      return { ok: true };
    });
  }

  return { get, inspect, review };
}
