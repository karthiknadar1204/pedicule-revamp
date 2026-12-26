import { randomUUID } from "node:crypto";
import { eq, sql, and } from "drizzle-orm";
import {
  type SetupRepository,
  type CrawlPage,
  type SiteDesign,
  type SiteDigest,
  type InventorySnapshot,
} from "@repo/contracts";
import type { Database } from "./index";
import { setScope, type Tx } from "./tenant";
import { matches, type ProviderScope } from "./provider-targets";
import {
  inventories,
  type Inventory,
  type Reading,
  type SavedInventory,
} from "./inventory-schema";
import {
  verifiedSite,
  scopeChanged,
  day,
  newScan,
  type Site,
} from "./inventory";
import { prepareProfile, finishProfile } from "./inventory-profile";
import { claimMinutes, maxAttempts } from "./workflows";

export type InventoryEvent = ProviderScope & {
  id: string;
  delivery: string;
  checkpoint: number;
};
type Target = ProviderScope & { ownerId: string };
type Patch = Partial<Inventory>;
type Batch = Reading &
  Pick<Inventory, "skipped" | "notes"> & {
    denied: boolean;
    unreachable: boolean;
    digest?: SiteDigest;
  };
type Candidate = { site: Site; row: Inventory };
const minute = 60000;
const expiry = () => new Date(Date.now() + claimMinutes * minute);
async function targets(database: Database, scope: ProviderScope | undefined) {
  const { rows } = await database.db.execute<Target>(
    sql`select * from pedicule.inventory_targets(${scope?.workspaceId ?? null},${scope?.projectId ?? null})`,
  );
  return rows;
}
async function locked<T>(
  database: Database,
  target: Target,
  fn: (tx: Tx, site: Site, row: Inventory | undefined) => Promise<T>,
) {
  const { workspaceId, projectId, ownerId } = target;
  return database.db.transaction(async (tx) => {
    await setScope(tx, ownerId, workspaceId, projectId, "");
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${workspaceId},0))`,
    );
    const site = await verifiedSite(tx, target);
    if (!site) return;
    const [row] = await tx
      .select()
      .from(inventories)
      .where(matches(target, inventories))
      .for("update");
    return fn(tx, site, row);
  });
}

function claim(site: Site, row: Inventory | undefined): Patch | undefined {
  const lease = { delivery: randomUUID(), nextAt: expiry() };
  const start = {
    status: "running",
    startedAt: new Date(),
    attempts: 1,
  } as const;
  if (!row || scopeChanged(site, row))
    return { ...newScan(site, row), ...start, ...lease };
  if (!row.nextAt || row.nextAt.getTime() > Date.now()) return;
  if (row.status === "queued" || row.status === "running") {
    if (row.attempts >= maxAttempts)
      return {
        status: "failed",
        error: "INTERRUPTED",
        delivery: null,
        nextAt: new Date(Date.now() + day),
        finishedAt: new Date(),
        reading: null,
      };
    return {
      ...lease,
      status: "running",
      attempts: row.attempts + 1,
      startedAt: row.startedAt ?? new Date(),
      error: null,
    };
  }
  if (
    row.snapshot &&
    (["queued", "running"].includes(row.profileStatus) ||
      (!row.profileLocked &&
        ["failed", "unavailable"].includes(row.profileStatus) &&
        row.profileAttempts < maxAttempts &&
        Date.now() - Date.parse(row.snapshot.at) < 7 * day))
  ) {
    return { ...lease, profileStatus: row.profileJob ? "running" : "queued" };
  }
  return { ...newScan(site, row), ...start, ...lease };
}
export async function claimInventories(
  database: Database,
  scope?: ProviderScope,
): Promise<InventoryEvent[]> {
  const due = await targets(database, scope);
  const results = await Promise.allSettled(
    due.map((target) =>
      locked(database, target, async (tx, site, row) => {
        const patch = claim(site, row);
        if (!patch) return;
        const { workspaceId, projectId } = target;
        const [value] = await tx
          .insert(inventories)
          .values({
            workspaceId,
            projectId,
            url: site.url,
            exclusions: site.exclusions,
            ...patch,
          })
          .onConflictDoUpdate({
            target: [inventories.workspaceId, inventories.projectId],
            set: patch,
          })
          .returning({
            id: inventories.id,
            delivery: inventories.delivery,
            checkpoint: inventories.checkpoint,
          });
        if (value?.delivery)
          return {
            workspaceId,
            projectId,
            id: value.id,
            delivery: value.delivery,
            checkpoint: value.checkpoint,
          };
      }),
    ),
  );
  const out: InventoryEvent[] = [];
  for (const result of results) {
    if (result.status === "rejected")
      console.warn(JSON.stringify({ event: "inventory_claim_failed" }));
    else if (result.value) out.push(result.value);
  }
  return out;
}
type Save = (change: Patch) => Promise<void>;
async function active<T>(
  database: Database,
  event: InventoryEvent,
  fn: (tx: Tx, input: Candidate, save: Save) => Promise<T>,
) {
  const [target] = await targets(database, event);
  if (!target) return;
  return locked(database, target, async (tx, site, row) => {
    if (
      !row ||
      scopeChanged(site, row) ||
      row.delivery !== event.delivery ||
      row.id !== event.id
    )
      return;
    return fn(tx, { row, site }, async (patch) => {
      await tx
        .update(inventories)
        .set(patch)
        .where(
          and(
            matches(event, inventories),
            eq(inventories.delivery, event.delivery),
          ),
        );
    });
  });
}
function failed(row: Inventory, denied: boolean): Patch {
  const again = !denied && row.attempts < maxAttempts;
  return {
    status: again ? "queued" : "failed",
    error: denied ? "SITE_BLOCKED" : "READ_FAILED",
    delivery: null,
    finishedAt: again ? null : new Date(),
    nextAt: new Date(Date.now() + (again ? minute * 2 ** row.attempts : day)),
    reading: null,
  };
}
function combine(prior: Reading | null, batch: Batch): Reading {
  return {
    cursor: batch.cursor,
    pages: [...(prior?.pages ?? []), ...batch.pages],
    home: batch.home ?? prior?.home ?? null,
    source: batch.source,
    truncated: batch.truncated || !!prior?.truncated,
  };
}
function snapshotFor(
  row: Inventory,
  reading: Reading,
  digest: SiteDigest,
  design: SiteDesign,
): SavedInventory {
  const previous = new Map(
    [...(row.snapshot?.unavailable ?? []), ...(row.snapshot?.pages ?? [])].map(
      (page) => [page.url, page],
    ),
  );
  const skipped = new Map(row.skipped.map((item) => [item.url, item.reason]));
  const pages = reading.pages.map((page) => {
    const prior = previous.get(page.url);
    previous.delete(page.url);
    const same = prior?.fingerprint === page.fingerprint;
    const change: InventorySnapshot["pages"][number]["change"] = prior
      ? same
        ? "unchanged"
        : "changed"
      : "new";
    return { ...page, change, version: (prior?.version ?? 0) + (same ? 0 : 1) };
  });
  const unavailable: NonNullable<SavedInventory["unavailable"]> = [];
  const removed: string[] = [];
  for (const { url, version, fingerprint } of previous.values()) {
    const reason = skipped.get(url);
    if (
      (reason && reason !== "http_404" && reason !== "http_410") ||
      reading.truncated
    ) {
      if (unavailable.length < 150)
        unavailable.push({ url, version, fingerprint });
    } else removed.push(url);
  }
  return {
    id: row.id,
    at: new Date().toISOString(),
    url: reading.home?.url ?? row.url,
    home: reading.home,
    design,
    source: reading.source,
    truncated: reading.truncated,
    digest,
    pages,
    unavailable,
    removed,
  };
}
export type InventoryReader = {
  read: (site: string, exclusions: string[], cursor: unknown) => Promise<Batch>;
  digest: (pages: CrawlPage[]) => SiteDigest;
  capture?: (
    site: string,
    url: string,
    exclusions: string[],
  ) => Promise<{ design: SiteDesign; image: string } | null>;
  repository?: (
    repo: SetupRepository,
    root: string,
    url: string,
    exclusions: string[],
  ) => Promise<Batch | null>;
};
type Step = "read" | "capture" | "profile" | "poll" | "done";
function stage(row: Inventory): Step {
  if (row.status === "running")
    return row.reading && row.reading.cursor === null ? "capture" : "read";
  return ["queued", "running"].includes(row.profileStatus) ? "profile" : "done";
}
export function inventoryRunner(
  database: Database,
  vault: string | undefined,
  reader: InventoryReader,
) {
  async function advance(event: InventoryEvent): Promise<Step> {
    const currentScan = await active(
      database,
      event,
      async (_tx, candidate) => candidate,
    );
    if (!currentScan) return "done";
    const { row: input, site: sourceSite } = currentScan;
    const current = stage(input);
    if (input.checkpoint !== event.checkpoint) return current;
    const increment = { checkpoint: input.checkpoint + 1, nextAt: expiry() };
    if (current === "read") {
      let batch = await reader.read(
        input.url,
        input.exclusions,
        input.reading?.cursor ?? null,
      );
      if (
        batch.unreachable &&
        !batch.denied &&
        !input.reading &&
        reader.repository
      ) {
        const repo = sourceSite.setup?.repository;
        const inspection = sourceSite.setup?.repositoryReview?.inspection;
        if (
          repo &&
          inspection &&
          inspection.sha === repo.sha &&
          inspection.site === input.url &&
          !inspection.proposal &&
          inspection.identity.verdict === "match" &&
          inspection.identity.root !== null
        ) {
          const fallback = await reader.repository(
            repo,
            inspection.identity.root,
            input.url,
            input.exclusions,
          );
          if (fallback?.pages.length) batch = fallback;
        }
      }
      const reading = combine(input.reading, batch);
      return (
        (await active(database, event, async (_tx, { row }, save) => {
          if (row.checkpoint !== event.checkpoint) return stage(row);
          const progress = {
            ...increment,
            notes: [...new Set([...row.notes, ...batch.notes])],
            skipped: [...row.skipped, ...batch.skipped].slice(-500),
          };
          if (batch.denied || (!reading.cursor && !reading.pages.length)) {
            await save({ ...progress, ...failed(row, batch.denied) });
            return "done";
          }
          await save({
            ...progress,
            reading: {
              ...reading,
              ...(batch.digest ? { digest: batch.digest } : {}),
            },
          });
          return reading.cursor ? "read" : "capture";
        })) ?? "done"
      );
    }
    if (current === "capture" && input.reading) {
      const reading = input.reading;
      const capture =
        reading.source === "repo"
          ? null
          : await reader.capture?.(
              input.url,
              reading.home?.url ?? input.url,
              input.exclusions,
            );
      const design = capture?.design ?? {
        colors: [],
        fonts: [],
        logo: null,
        screenshot: false,
      };
      const snapshot = snapshotFor(
        input,
        reading,
        reading.digest ?? reader.digest(reading.pages),
        design,
      );
      return (
        (await active(database, event, async (_tx, { row }, save) => {
          if (row.checkpoint !== event.checkpoint) return stage(row);
          const changed =
            !row.snapshot ||
            snapshot.removed.length > 0 ||
            snapshot.source !== row.snapshot.source ||
            snapshot.pages.some((p) => p.change !== "unchanged") ||
            snapshot.home?.fingerprint !== row.snapshot.home?.fingerprint;
          const generate =
            !row.profileLocked &&
            row.profileStatus !== "uncertain" &&
            (changed || !row.profile);
          const nextAt = generate ? expiry() : new Date(Date.now() + 7 * day);
          const notes =
            capture || reading.source === "repo"
              ? row.notes
              : [...row.notes, "The browser preview was unavailable."];
          await save({
            ...increment,
            notes,
            snapshot,
            screenshot: capture?.image ?? null,
            nextAt,
            status: "completed",
            finishedAt: new Date(),
            reading: null,
            error: null,
            delivery: generate ? row.delivery : null,
            profileStatus: generate
              ? "queued"
              : row.profileStatus === "uncertain"
                ? "uncertain"
                : "completed",
          });
          return generate ? "profile" : "done";
        })) ?? "done"
      );
    }
    if (current !== "profile") return "done";
    const prepared = await active(
      database,
      event,
      async (tx, { row, site }, save) => {
        if (row.checkpoint !== event.checkpoint) return;
        const { change, request } = await prepareProfile(tx, row, site, vault);
        await save({
          ...change,
          ...(!request && change.profileStatus !== "uncertain"
            ? { delivery: null }
            : {}),
        });
        if (request)
          return { request, job: (change.profileJob ?? row.profileJob)?.id };
      },
    );
    if (!prepared) return "done";
    const result = await prepared.request();
    return (
      (await active(database, event, async (tx, { row, site }, save) => {
        if (
          row.profileJob?.id !== prepared.job ||
          row.checkpoint !== event.checkpoint
        )
          return stage(row);
        const change = await finishProfile(tx, row, site, result);
        const pending = change.profileStatus === "running";
        await save({
          ...increment,
          ...change,
          delivery: pending ? row.delivery : null,
        });
        return pending ? "poll" : "done";
      })) ?? "done"
    );
  }
  return { advance };
}
