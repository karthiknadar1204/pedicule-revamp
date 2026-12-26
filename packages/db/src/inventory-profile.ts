import { createHmac, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { onboardingRoute } from "./automation";
import type { Inventory, ProfileJob } from "./inventory-schema";
import { openCredential } from "./provider-credentials";
import { connections, priceVersions } from "./provider-schema";
import { matches } from "./provider-targets";
import { day, scopeChanged, type Site } from "./inventory";
import { WorkspaceError, type Tx } from "./tenant";
import { providerVerifications } from "./verification-schema";
import {
  requestWebsiteProfile,
  type WebsiteProfileOutcome,
} from "./website-profile";
import { claimMinutes, maxAttempts } from "./workflows";

type Prepared = {
  change: Partial<Inventory>;
  request?: () => Promise<WebsiteProfileOutcome>;
};

const minute = 60_000;
const hour = 60 * minute;
function nextScan(row: Inventory) {
  return new Date(
    (row.snapshot ? Date.parse(row.snapshot.at) : Date.now()) + 7 * day,
  );
}
function review(row: Inventory, job: ProfileJob): Partial<Inventory> {
  return {
    profileJob: job,
    profileStatus: "uncertain",
    profileError: "RECEIPT_REQUIRED",
    nextAt: nextScan(row),
  };
}
function unavailable(row: Inventory): Prepared {
  if (row.profileJob?.responseId)
    return { change: review(row, row.profileJob) };
  return {
    change: {
      profileStatus: "unavailable",
      profileJob: null,
      profileError: "CONNECTION_UNAVAILABLE",
      nextAt: new Date(Date.now() + 6 * hour),
    },
  };
}

async function selectJob(
  tx: Tx,
  row: Inventory,
  snapshotId: string,
): Promise<ProfileJob | undefined> {
  const previous = row.profileJob;
  if (previous?.responseId) return previous;
  const route = await onboardingRoute(tx, row);
  if (!route?.target.price) return;
  if (
    previous &&
    (previous.pin.connectionId !== route.pin.connectionId ||
      previous.pin.version !== route.pin.version ||
      previous.pin.model !== route.pin.model ||
      previous.priceId !== route.target.price.id ||
      previous.snapshotId !== snapshotId)
  )
    return;
  return {
    id: previous?.id ?? randomUUID(),
    pin: route.pin,
    priceId: route.target.price.id,
    snapshotId,
    submittedAt: new Date().toISOString(),
    responseId: null,
  };
}

async function credential(
  tx: Tx,
  row: Inventory,
  job: ProfileJob,
  vault: string,
) {
  const { pin } = job;
  const [route] = await tx
    .select({ connection: connections, rates: priceVersions.rates })
    .from(connections)
    .innerJoin(priceVersions, eq(priceVersions.id, job.priceId))
    .where(
      and(
        matches(row, connections),
        eq(connections.id, pin.connectionId),
        eq(connections.version, pin.version),
        eq(connections.supplier, pin.supplier),
        eq(connections.status, "verified"),
        sql`pedicule.connection_granted(${row.workspaceId},${row.projectId},${connections.ownerId})`,
      ),
    )
    .for("share", { of: connections });
  if (!route?.connection.verifiedModels.includes(pin.model)) return;
  const proof = createHmac("sha256", vault)
    .update(
      JSON.stringify([
        "website-profile",
        row.workspaceId,
        row.projectId,
        job.snapshotId,
        job.id,
        pin.connectionId,
        pin.version,
        pin.supplier,
        pin.model,
        job.priceId,
      ]),
    )
    .digest("hex");
  return {
    operationId: job.id,
    proof,
    key: openCredential(route.connection, vault),
    supplier: pin.supplier,
    model: pin.model,
    price: { id: job.priceId, ...route.rates },
  };
}

export async function prepareProfile(
  tx: Tx,
  row: Inventory,
  site: Site,
  vault: string | undefined,
): Promise<Prepared> {
  const { snapshot, profileJob } = row;
  if (
    !snapshot ||
    (row.profileStatus !== "queued" && row.profileStatus !== "running")
  )
    return { change: {} };
  if (
    profileJob &&
    !profileJob.responseId &&
    row.profileError !== "PROVIDER_RETRY"
  )
    return { change: review(row, profileJob) };
  if (!profileJob?.responseId && row.profileLocked)
    return {
      change: {
        profileStatus: "completed",
        profileJob: null,
        profileError: null,
        nextAt: nextScan(row),
      },
    };
  if (!profileJob?.responseId && row.profileAttempts >= maxAttempts)
    return {
      change: {
        profileStatus: "failed",
        profileJob: null,
        profileError: "RETRIES_EXHAUSTED",
        nextAt: nextScan(row),
      },
    };
  if (!vault) return unavailable(row);
  const job = await selectJob(tx, row, snapshot.id);
  if (!job) return unavailable(row);
  let call;
  try {
    call = await credential(tx, row, job, vault);
  } catch (error) {
    if (!(error instanceof WorkspaceError)) throw error;
    return unavailable(row);
  }
  if (!call) return unavailable(row);
  const input = {
    name: site.company || snapshot.home?.brand || site.hostname,
    language: site.language || snapshot.home?.language || "",
    digest: snapshot.digest,
    pages: snapshot.pages,
    home: snapshot.home,
  };
  return {
    change: {
      profileStatus: "running",
      profileError: null,
      profileJob: job,
      profileAttempts: row.profileAttempts + (job.responseId ? 0 : 1),
      nextAt: new Date(Date.now() + claimMinutes * minute),
    },
    request: () => requestWebsiteProfile(call, input, job.responseId),
  };
}

export async function finishProfile(
  tx: Tx,
  row: Inventory,
  site: Site,
  outcome: WebsiteProfileOutcome,
): Promise<Partial<Inventory>> {
  const job = row.profileJob;
  if (!job) return {};
  if (outcome.status === "uncertain") return review(row, job);
  if (outcome.status === "pending") {
    const current = { ...job, responseId: outcome.responseId };
    if (Date.now() - Date.parse(job.submittedAt) >= claimMinutes * minute)
      return review(row, current);
    return { profileJob: current, profileStatus: "running" };
  }
  if (outcome.status === "accepted") {
    const { searchCalls, ...usage } = outcome.usage;
    await tx
      .insert(providerVerifications)
      .values({
        workspaceId: row.workspaceId,
        projectId: row.projectId,
        id: job.id,
        ...job.pin,
        ...usage,
        search: false,
        searches: searchCalls,
      })
      .onConflictDoNothing();
  }
  const finished = {
    profileStatus: "completed",
    profileJob: null,
    profileError: null,
    nextAt: nextScan(row),
  } as const;
  if (row.profileLocked) return finished;
  if (row.snapshot?.id !== job.snapshotId || scopeChanged(site, row))
    return {
      profileStatus: "idle",
      profileJob: null,
      profileError: null,
      nextAt: new Date(),
    };
  if (outcome.status === "accepted" && outcome.valid && outcome.profile)
    return { ...finished, profile: outcome.profile };
  const exhausted = row.profileAttempts >= maxAttempts;
  if (!exhausted && outcome.status === "retry" && !job.responseId)
    return {
      profileStatus: "failed",
      profileError: "PROVIDER_RETRY",
      profileJob: job,
      nextAt: new Date(
        Date.now() + Math.min(16, 2 ** row.profileAttempts) * minute,
      ),
    };
  return {
    profileStatus: "failed",
    profileJob: null,
    profileError: exhausted
      ? "RETRIES_EXHAUSTED"
      : outcome.status === "accepted"
        ? "INVALID_RESULT"
        : "PROVIDER_REJECTED",
    nextAt: exhausted ? nextScan(row) : new Date(Date.now() + 6 * hour),
  };
}
