import { googleService, WorkspaceError, type setupService } from "@repo/db";
import {
  chooseSearchProperty,
  type SetupState,
  type GoogleService,
} from "@repo/contracts";
import {
  GoogleError,
  googleProperties,
  googleBatch,
  withGoogleAccess,
} from "@repo/google";
import { guardedFetch } from "worker/website";
import type { Reporting } from "./google-routes";

type Store = ReturnType<typeof googleService>;

export async function publicText(url: URL, limit: number): Promise<string> {
  const signal = AbortSignal.timeout(5000);
  let target = url;
  for (let n = 0; n < 3; n++) {
    const response = await guardedFetch(target, signal);
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      const next = location && URL.parse(location, target);
      if (
        !next ||
        next.protocol !== "https:" ||
        next.port ||
        next.username ||
        next.password ||
        next.hostname.replace(/^www\./, "") !==
          url.hostname.replace(/^www\./, "") ||
        next.pathname !== url.pathname
      )
        return "";
      target = next;
      continue;
    }
    if (
      response.status !== 200 ||
      !response.body ||
      Number(response.headers.get("content-length")) > limit
    ) {
      await response.body?.cancel();
      return "";
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const bytes of response.body) {
      size += bytes.length;
      if (size > limit) return "";
      chunks.push(bytes);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  return "";
}

export async function googleAccess<T>(
  store: Store,
  config: Reporting,
  grantId: string,
  service: GoogleService,
  renew: boolean,
  run: (token: string) => Promise<T>,
) {
  const grant = await store.credential(grantId);
  if (!config || !grant.services.includes(service) || !grant.refreshToken)
    throw new WorkspaceError(409, "GOOGLE_RECONNECT");
  try {
    return await withGoogleAccess(
      config,
      grant,
      renew,
      (updated) => store.refresh(grantId, updated),
      run,
    );
  } catch (error) {
    if (error instanceof GoogleError && error.kind === "reconnect")
      await store.invalidate(grantId);
    throw error;
  }
}

export function discover(
  store: Store,
  config: Reporting,
  grantId: string,
  service: GoogleService,
  renew: boolean,
) {
  return googleAccess(store, config, grantId, service, renew, (token) =>
    googleProperties(token, service),
  );
}

export async function verifySearch(
  store: ReturnType<typeof googleService>,
  setup: ReturnType<typeof setupService>,
  config: Reporting,
  url: string,
  connect: boolean,
  preferredGrantId?: string,
): Promise<SetupState["google"]> {
  if (!config) return "unknown";
  const { links, grants } = await store.status();
  const linked = links.find((l) => l.property.service === "search");
  const candidates = grants.filter(
    (g) =>
      g.services.includes("search") &&
      !g.reconnect &&
      (linked
        ? linked.grantId === g.id
        : !preferredGrantId || g.id === preferredGrantId),
  );
  if (!candidates.length)
    return linked || grants.some((g) => g.services.includes("search"))
      ? "revoked"
      : "missing";
  if (!linked && !connect) return "connected";
  const rows = await Promise.allSettled(
    candidates.map(async (g) => {
      const list = await discover(store, config, g.id, "search", false);
      const property = chooseSearchProperty(
        url,
        list,
        linked?.property.id ?? null,
      );
      if (
        !property ||
        (linked &&
          linked.property.id !== property.id &&
          (linked.lastSyncedAt || !connect))
      )
        return [];
      return [{ grantId: g.id, property }];
    }),
  );
  const choices = rows.flatMap((r) =>
    r.status === "fulfilled" ? r.value : [],
  );
  const error = rows.find((r) => r.status === "rejected");
  if (!choices.length && error?.status === "rejected")
    return error.reason instanceof GoogleError &&
      error.reason.kind === "reconnect"
      ? "revoked"
      : "unknown";
  if (!choices.length) return "mismatch";
  if (choices.length !== 1 || error) return "connected";
  const { grantId, property } = choices[0]!;
  const linkId =
    linked?.property.id === property.id
      ? linked.id
      : await store.link(grantId, property, linked?.id);
  const data = await setup.current();
  if (data.setup.search?.linkId !== linkId) {
    try {
      const grant = await store.credential(grantId);
      const end = new Date(),
        start = new Date(end);
      start.setUTCMonth(start.getUTCMonth() - 16);
      const result = await withGoogleAccess(
        config,
        grant,
        false,
        (tokens) => store.refresh(grantId, tokens),
        (token) =>
          googleBatch(token, {
            property,
            report: "totals",
            from: start.toISOString().slice(0, 10),
            to: end.toISOString().slice(0, 10),
            offset: 0,
          }),
      );
      const earliest = result.rows
        .filter((r) => r.impressions > 0)
        .map((r) => r.date)
        .sort()[0];
      if (earliest) await setup.searched(linkId, earliest);
    } catch (error) {
      if (error instanceof GoogleError && error.kind === "reconnect") {
        await store.invalidate(grantId);
        return "revoked";
      }
    }
  }
  return "ready";
}
