import { randomUUID } from "node:crypto";
import { and, sql } from "drizzle-orm";
import {
  inventoryEdit,
  reconcileWorkflow,
  type CurrentUser,
  type WebsiteInventory,
  type WebsiteProfile,
} from "@repo/contracts";
import type { Database } from "./index";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { matches, type ProviderScope } from "./provider-targets";
import { currentClaims } from "./website-profile";
import { siteProfiles } from "./site-schema";
import { inventories, type Inventory } from "./inventory-schema";

export type Site = typeof siteProfiles.$inferSelect;
export const day = 86400000;
export function scopeChanged(site: Site, row: Inventory) {
  return (
    site.url !== row.url ||
    JSON.stringify(site.exclusions) !== JSON.stringify(row.exclusions)
  );
}
export async function verifiedSite(tx: Tx, scope: ProviderScope) {
  const [site] = await tx
    .select()
    .from(siteProfiles)
    .where(
      and(
        matches(scope, siteProfiles),
        sql`pedicule.host_verified(${scope.workspaceId},${scope.projectId},${siteProfiles.hostname})`,
      ),
    );
  return site;
}
export function newScan(
  site: Site,
  row: Inventory | undefined,
): Partial<Inventory> {
  const changed = row && scopeChanged(site, row);
  const uncertain =
    row?.profileStatus === "uncertain" ||
    (row?.profileStatus === "running" && !!row.profileJob);
  return {
    url: site.url,
    exclusions: site.exclusions,
    id: randomUUID(),
    status: "queued",
    delivery: null,
    startedAt: null,
    finishedAt: null,
    nextAt: new Date(),
    attempts: 0,
    checkpoint: 0,
    reading: null,
    notes: [],
    skipped: [],
    error: null,
    ...(changed
      ? {
          snapshot: null,
          screenshot: null,
          profile: row.profileLocked ? { ...row.profile!, claims: [] } : null,
        }
      : {}),
    ...(uncertain
      ? {
          profileStatus: "uncertain" as const,
          profileError: "RECEIPT_REQUIRED",
        }
      : {
          profileStatus: row?.profileLocked ? "completed" : "idle",
          profileJob: null,
          profileAttempts: 0,
          profileError: null,
        }),
  };
}
export function queueProfile(): Partial<Inventory> {
  return {
    profileStatus: "queued",
    profileAttempts: 0,
    profileError: null,
    profileJob: null,
    delivery: null,
    nextAt: new Date(),
  };
}
function presentation(site: Site, row: Inventory): WebsiteInventory {
  const {
    id,
    status,
    attempts,
    startedAt,
    finishedAt,
    nextAt,
    error,
    notes,
    skipped,
    profileStatus,
    profileError,
    profileLocked,
    snapshot,
  } = row;
  const profile = row.profile
    ? { ...row.profile, claims: currentClaims(row.profile, snapshot) }
    : null;
  if (profile && site.editedAt) {
    if (site.company) profile.name = site.company.slice(0, 80);
    if (site.description) profile.short = site.description.slice(0, 160);
  }
  return {
    id,
    status,
    attempts,
    startedAt: startedAt?.toISOString() ?? null,
    finishedAt: finishedAt?.toISOString() ?? null,
    nextAt: nextAt?.toISOString() ?? null,
    error,
    notes,
    skipped,
    profileStatus,
    profileError,
    profileLocked,
    profile,
    canReconcile:
      profileStatus === "uncertain" &&
      row.profileJob?.pin.supplier === "openai",
    processed:
      row.reading?.pages.length ??
      (status === "completed" ? (snapshot?.pages.length ?? 0) : 0),
    snapshot: snapshot
      ? {
          id: snapshot.id,
          at: snapshot.at,
          url: snapshot.url,
          design: snapshot.design,
          source: snapshot.source,
          truncated: snapshot.truncated,
          digest: snapshot.digest,
          removed: snapshot.removed,
          pages: snapshot.pages.map(({ text, ...page }) => ({
            ...page,
            sample: text.slice(0, 600),
          })),
        }
      : null,
  };
}
export function inventoryService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  const { scoped } = tenant(database, actor);
  const filter = matches(scope, inventories);
  function access<T>(
    mode: "read" | "crawl" | "owner",
    action: (
      tx: Tx,
      site: Site | undefined,
      row: Inventory | undefined,
    ) => Promise<T>,
  ) {
    return scoped(
      scope.workspaceId,
      scope.projectId,
      mode === "read" ? "read" : "write",
      async (tx, role) => {
        if (mode !== "read")
          authorize(role, mode === "owner" ? "spend" : "sites.manage");
        const site = await verifiedSite(tx, scope);
        if (!site && mode !== "read")
          throw new WorkspaceError(409, "SITE_UNVERIFIED");
        const [row] = site
          ? await tx.select().from(inventories).where(filter)
          : [];
        return action(tx, site, row);
      },
    );
  }
  function save(tx: Tx, site: Site, change: Partial<Inventory>) {
    return tx
      .insert(inventories)
      .values({
        ...scope,
        url: site.url,
        exclusions: site.exclusions,
        ...change,
      })
      .onConflictDoUpdate({
        target: [inventories.workspaceId, inventories.projectId],
        set: change,
      })
      .returning({ id: inventories.id })
      .then((r) => required(r[0]));
  }
  function current(
    site: Site | undefined,
    row: Inventory | undefined,
    id: string,
  ) {
    if (!site || !row || row.id !== id || scopeChanged(site, row))
      throw new WorkspaceError(409, "QUEUE_CHANGED");
    return row;
  }
  function start() {
    return access("crawl", async (tx, site, row) => {
      if (row && !scopeChanged(site!, row)) {
        if (row.status === "queued" || row.status === "running")
          return { id: row.id };
        if (row.profileStatus === "running" || row.profileStatus === "queued")
          throw new WorkspaceError(409, "QUEUE_CHANGED");
      }
      return save(tx, site!, newScan(site!, row));
    });
  }
  function cancel(id: string) {
    return access("crawl", async (tx, site, row) => {
      const run = current(site, row, id);
      if (!["queued", "running"].includes(run.status))
        throw new WorkspaceError(409, "QUEUE_CHANGED");
      return save(tx, site!, {
        status: "cancelled",
        delivery: null,
        reading: null,
        finishedAt: new Date(),
        nextAt: new Date(Date.now() + 7 * day),
      });
    });
  }
  function generate(id: string, responseId: string | undefined) {
    return access("owner", async (tx, site, row) => {
      const run = current(site, row, id);
      if (run.profileLocked && !responseId)
        throw new WorkspaceError(409, "PROFILE_LOCKED");
      if (!run.snapshot || ["running", "queued"].includes(run.status))
        throw new WorkspaceError(409, "QUEUE_CHANGED");
      if (responseId !== undefined) {
        const job = run.profileJob;
        if (
          !job ||
          run.profileStatus !== "uncertain" ||
          job.pin.supplier !== "openai" ||
          !reconcileWorkflow.safeParse({ responseId }).success
        )
          throw new WorkspaceError(409, "QUEUE_CHANGED");
        return save(tx, site!, {
          profileJob: { ...job, responseId },
          profileStatus: "running",
          profileError: null,
          delivery: null,
          nextAt: new Date(),
        });
      }
      if (["running", "queued"].includes(run.profileStatus)) return { id };
      if (run.profileStatus === "uncertain")
        throw new WorkspaceError(409, "QUEUE_CHANGED");
      return save(tx, site!, queueProfile());
    });
  }
  function edit(id: string | null, profile: WebsiteProfile) {
    return access("owner", async (tx, site, row) => {
      if ((row?.id ?? null) !== id || (row && scopeChanged(site!, row)))
        throw new WorkspaceError(409, "QUEUE_CHANGED");
      if (!inventoryEdit.safeParse({ id, profile }).success)
        throw new WorkspaceError(400, "INVALID_INPUT");
      const claims = row?.profile?.claims ?? [];
      const company =
        site!.company.slice(0, 80) === profile.name
          ? site!.company
          : profile.name;
      const description =
        site!.description.slice(0, 160) === profile.short
          ? site!.description
          : profile.short;
      await tx
        .update(siteProfiles)
        .set({ company, description, editedAt: new Date() })
        .where(matches(scope, siteProfiles));
      return save(tx, site!, {
        profile: { ...profile, claims },
        profileLocked: true,
        ...(row?.profileJob
          ? {}
          : { profileStatus: "completed", profileError: null }),
      });
    });
  }
  return {
    start,
    cancel,
    generate,
    edit,
    get: () =>
      access("read", async (_tx, site, row) =>
        site && row && !scopeChanged(site, row)
          ? presentation(site, row)
          : null,
      ),
    preview: (id: string, url: string) =>
      access("read", async (_tx, site, row) => {
        const snapshot = row?.snapshot;
        if (
          !row ||
          !site ||
          scopeChanged(site, row) ||
          !snapshot ||
          snapshot.id !== id ||
          snapshot.source === "repo" ||
          !(
            snapshot.url === url ||
            snapshot.pages.some((p) => p.url === url && p.exact)
          )
        )
          throw new WorkspaceError(404, "NOT_FOUND");
        return {
          site: site.url,
          url,
          exclusions: site.exclusions,
          image: snapshot.url === url ? row.screenshot : null,
        };
      }),
  };
}
