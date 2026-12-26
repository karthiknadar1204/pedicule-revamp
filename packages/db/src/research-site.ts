import { inventories } from "./inventory-schema";
import { scopeChanged, verifiedSite } from "./inventory";
import { preferences } from "./setup-rules";
import { defaultMarket } from "./keyword-rules";
import { marketFor } from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

export async function researchSite(tx: Tx, scope: ProviderScope) {
  const site = await verifiedSite(tx, scope);
  const [scan] = await tx
    .select()
    .from(inventories)
    .where(matches(scope, inventories));
  const current = site && scan && !scopeChanged(site, scan) ? scan : null;
  const profile = current?.profile;
  const prefs = site ? preferences(site, null, profile ?? null) : null;
  const market = defaultMarket(prefs?.country ?? "", prefs?.language ?? "");
  const stored = await marketFor(tx, scope, market);
  return { site, current, market, profile, prefs, stored };
}
