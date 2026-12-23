import { randomUUID } from "node:crypto";
import {
  canonicalPage,
  normalizeWebsite,
  ownsSourcePage,
  sourceDomain,
} from "@repo/contracts";
import { and, desc, eq, lt, sql, type SQL } from "drizzle-orm";
import { enqueueInspection } from "./investigations";
import {
  pageInspections as inspections,
  pages,
  pageVersions as versions,
} from "./page-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { reportSnapshot } from "./reports";
import { projectDomains, siteProfiles } from "./site-schema";
import { tasks } from "./task-schema";
import { WorkspaceError, type Tx } from "./tenant";

type Delivery = {
  url: string;
  taskId: string;
  acceptedAt: string;
  publishedAt: string;
  previousPublishedAt: string | null;
  destination: string | null;
  confirmation: string | null;
  rollback: boolean;
};

async function target(
  tx: Tx,
  scope: ProviderScope,
  url: string,
  destination: string | null,
) {
  const address = normalizeWebsite(url);
  if (!address || canonicalPage(url) !== url || url.includes("#"))
    throw new WorkspaceError(400, "DELIVERY_SCOPE");
  const [site] = await tx
    .select()
    .from(siteProfiles)
    .where(matches(scope, siteProfiles));
  if (!site?.reviewed) throw new WorkspaceError(409, "PROFILE_REQUIRED");
  const hosts = await tx
    .select()
    .from(projectDomains)
    .where(matches(scope, projectDomains));
  const domains = new Set(hosts.map((h) => sourceDomain(h.hostname)));
  const owned = ownsSourcePage(url, domains, site.exclusions);
  const publisher =
    destination && !domains.has(sourceDomain(new URL(destination).hostname));
  if (publisher ? url !== destination : !owned)
    throw new WorkspaceError(400, "DELIVERY_SCOPE");
  return { site, owned };
}

export async function queueDelivery(
  tx: Tx,
  scope: ProviderScope,
  url: string,
  destination: string | null,
) {
  const { rows } = await tx.execute<{ allowed: boolean }>(
    sql`select pedicule.manages_site(${scope.workspaceId}, ${scope.projectId}) as allowed`,
  );
  if (!rows[0]?.allowed) throw new WorkspaceError(403, "FORBIDDEN");
  const { site, owned } = await target(tx, scope, url, destination);
  const { snapshotId } = await reportSnapshot(
    tx,
    scope,
    site.timeZone || "UTC",
    { cohort: "all" },
  );
  await tx
    .insert(pages)
    .values({ ...scope, url, origins: ["Action"] })
    .onConflictDoNothing();
  return enqueueInspection(
    tx,
    scope,
    site,
    snapshotId,
    { url, market: site.market || "Unspecified", requestKey: randomUUID() },
    owned,
  );
}

async function inspection(
  tx: Tx,
  scope: ProviderScope,
  condition: SQL | undefined,
) {
  const [row] = await tx
    .select({
      id: inspections.taskId,
      input: inspections.input,
      createdAt: inspections.createdAt,
      status: tasks.status,
      audit: versions.data,
      redirected: sql<boolean>`exists(select 1 from redirects r where r.version_id=${versions.id})`,
    })
    .from(inspections)
    .innerJoin(tasks, eq(tasks.id, inspections.taskId))
    .leftJoin(versions, eq(versions.id, inspections.taskId))
    .where(and(matches(scope, inspections), condition))
    .orderBy(desc(inspections.createdAt), desc(inspections.taskId))
    .limit(1);
  return row;
}
type Inspection = Awaited<ReturnType<typeof inspection>>;

export function inspectionStatus(
  row:
    | (Pick<NonNullable<Inspection>, "audit" | "redirected"> & {
        status: string | null;
      })
    | undefined,
) {
  if (row?.status === "queued" || row?.status === "running") return "pending";
  const audit = row?.audit;
  if (!audit || row?.redirected || audit.finalUrl !== audit.originalUrl)
    return "failed";
  if (audit.httpStatus === 404 || audit.httpStatus === 410) return "missing";
  return audit.httpStatus === 200 &&
    audit.status === "ready" &&
    audit.fingerprint &&
    !audit.renderingRequired
    ? "ready"
    : "failed";
}

export async function deliveryState(
  tx: Tx,
  scope: ProviderScope,
  taskId: string,
) {
  return inspectionStatus(
    await inspection(tx, scope, eq(inspections.taskId, taskId)),
  );
}

type Audit = (typeof versions.$inferSelect)["data"];

function unchanged(before: Audit, after: Audit) {
  if (before.fingerprint === after.fingerprint) return true;
  if (before.textFingerprint && after.textFingerprint)
    return before.textFingerprint === after.textFingerprint;
  return (
    before.excerpt === after.excerpt &&
    before.title === after.title &&
    JSON.stringify(before.headings) === JSON.stringify(after.headings)
  );
}

export async function verifyDelivery(
  tx: Tx,
  scope: ProviderScope,
  input: Delivery,
) {
  const { url, taskId, confirmation, rollback, destination } = input;
  const { owned, site } = await target(tx, scope, url, destination);
  const time = Date.parse(input.publishedAt);
  const previous = input.previousPublishedAt
    ? Date.parse(input.previousPublishedAt)
    : null;
  if (
    !Number.isFinite(time) ||
    time < Date.parse(input.acceptedAt) ||
    time > Date.now() ||
    (previous !== null && time <= previous)
  )
    throw new WorkspaceError(400, "DELIVERY_TIME");

  const page = sql`${inspections.input}->>'url'=${url}`;
  const latest = await inspection(tx, scope, page);
  const after = latest?.audit;
  if (
    !latest ||
    latest.id !== taskId ||
    inspectionStatus(latest) !== "ready" ||
    !after?.fingerprint ||
    latest.input.owned !== owned ||
    latest.input.company !== site.company
  )
    throw new WorkspaceError(409, "DELIVERY_FAILED");
  if (latest.createdAt.getTime() < time || Date.parse(after.observedAt) < time)
    throw new WorkspaceError(409, "DELIVERY_TIME");
  if (
    !owned &&
    (!confirmation?.trim() || (!rollback && after.articleStatus !== "included"))
  )
    throw new WorkspaceError(409, "DELIVERY_CONFIRMATION");

  const prior = await inspection(
    tx,
    scope,
    and(page, lt(versions.observedAt, new Date(time))),
  );
  const before = prior?.audit;
  const missing = inspectionStatus(prior) === "missing";
  if (owned && !missing && inspectionStatus(prior) !== "ready")
    throw new WorkspaceError(409, "DELIVERY_BASELINE");
  if (before && inspectionStatus(prior) === "ready" && unchanged(before, after))
    throw new WorkspaceError(409, "DELIVERY_UNCHANGED");
  if (rollback) {
    if (previous === null) throw new WorkspaceError(409, "DELIVERY_ROLLBACK");
    const match = await inspection(
      tx,
      scope,
      and(
        page,
        lt(versions.observedAt, new Date(previous)),
        sql`${versions.data}->>'status'='ready' and (${versions.data}->>'fingerprint'=${after.fingerprint}
      or ${versions.data}->>'textFingerprint'=${after.textFingerprint ?? null})`,
      ),
    );
    if (inspectionStatus(match) !== "ready")
      throw new WorkspaceError(409, "DELIVERY_ROLLBACK");
  }
  const restored =
    missing &&
    (await inspection(
      tx,
      scope,
      and(
        page,
        lt(versions.observedAt, new Date(time)),
        sql`${versions.data}->>'status'='ready'`,
      ),
    ));
  return {
    beforeId: prior?.id ?? null,
    afterId: latest.id,
    beforeHash: before?.fingerprint ?? null,
    afterHash: after.fingerprint,
    newPage: missing && !restored,
    verifiedAt: after.observedAt,
  };
}
