import { googleService, type setupService } from "@repo/db";
import { setupProperty, type SetupState } from "@repo/contracts";
import { GoogleError, googleBatch, withGoogleAccess } from "@repo/google";
import { discover, type Reporting } from "./google-routes";

export async function verifySearch(
  store: ReturnType<typeof googleService>,
  setup: ReturnType<typeof setupService>,
  config: Reporting,
  url: string,
  connect: boolean,
): Promise<SetupState["google"]> {
  if (!config) return "unknown";
  const { links, grants } = await store.status();
  const linked = links.find((l) => l.property.service === "search");
  const candidates = grants.filter(
    (g) =>
      g.services.includes("search") &&
      !g.reconnect &&
      (!linked || linked.grantId === g.id),
  );
  if (!candidates.length)
    return linked || grants.some((g) => g.services.includes("search"))
      ? "revoked"
      : "missing";
  if (!linked && !connect) return "connected";
  const rows = await Promise.allSettled(
    candidates.map(async (g) => {
      const list = await discover(store, config, g.id, "search", false);
      return list
        .filter(
          (p) =>
            setupProperty(url, p) && (!linked || p.id === linked.property.id),
        )
        .map((property) => ({ grantId: g.id, property }));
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
  const linkId = linked?.id ?? (await store.link(grantId, property));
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
