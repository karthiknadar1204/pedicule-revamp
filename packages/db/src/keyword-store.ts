import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  keywordReadiness,
  type KeywordInput,
  type KeywordRates,
  type KeywordResponse,
  type KeywordDashboard,
} from "@repo/contracts";
import {
  keywordTasks as tasks,
  keywordMarkets as markets,
} from "./keyword-schema";
import { connections } from "./provider-schema";
import { propertyLinks, searchDaily } from "./google-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { openCredential } from "./provider-credentials";
import { siteProfiles } from "./site-schema";
import { type Tx, WorkspaceError } from "./tenant";
import { type Market, validateMarket } from "./keyword-rules";

export type KeywordProvider = {
  keywordPricing: (
    key: string,
  ) => Promise<{ balance: number; rates: KeywordRates } | null>;
  keywordPlan: (input: KeywordInput) => unknown;
  runKeyword: (key: string, input: KeywordInput) => Promise<KeywordResponse>;
  readyRanks: (key: string) => Promise<string[] | null>;
  pollRank: (
    key: string,
    id: string,
    cost: number,
    sweep: boolean,
    tag: string,
  ) => Promise<KeywordResponse>;
  suggestKeywords: (
    seed: string,
    modifiers: string[],
    language: string,
  ) => Promise<string[]>;
};
export async function siteForKeywords(tx: Tx, scope: ProviderScope) {
  const [site] = await tx
    .select({
      hostname: siteProfiles.hostname,
      language: siteProfiles.language,
      market: siteProfiles.market,
      verified: sql<boolean>`pedicule.host_verified(${scope.workspaceId},${scope.projectId},${siteProfiles.hostname})`,
    })
    .from(siteProfiles)
    .where(matches(scope, siteProfiles));
  return site ? { ...site, domain: site.hostname.replace(/^www\./, "") } : null;
}
export async function keywordAccount(
  tx: Tx,
  scope: ProviderScope,
  vault: string | undefined,
) {
  const [row] = await tx
    .select()
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        eq(connections.supplier, "dataforseo"),
        eq(connections.status, "verified"),
        sql`pedicule.connection_granted(${connections.workspaceId},${connections.projectId},${connections.ownerId})`,
      ),
    )
    .orderBy(desc(connections.updatedAt), desc(connections.id))
    .limit(1);
  if (!row || !vault) return null;
  try {
    const key = openCredential(row, vault);
    const [prior] = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          matches(scope, tasks),
          eq(tasks.connectionId, row.id),
          eq(tasks.version, row.version),
          sql`input->>'operation'='rank' and response->>'id' IS NOT NULL`,
          inArray(tasks.status, ["complete", "pending", "expired"]),
        ),
      )
      .limit(1);
    return { key, id: row.id, version: row.version, prior: !!prior };
  } catch (error) {
    if (error instanceof WorkspaceError) return null;
    throw error;
  }
}
export type Account = NonNullable<Awaited<ReturnType<typeof keywordAccount>>>;
const balances = new Map<
  string,
  { balance: number | null; checkedAt: string; rates: KeywordRates }
>();
export async function checkBalance(
  provider: KeywordProvider,
  account: Account,
  refresh: boolean,
) {
  const id = account.id + "." + account.version;
  const previous = balances.get(id);
  if (
    previous &&
    !refresh &&
    Date.parse(previous.checkedAt) > Date.now() - 300000
  )
    return previous;
  const pricing = await provider.keywordPricing(account.key);
  const read = {
    balance: pricing?.balance ?? null,
    rates: pricing?.rates ?? {},
    checkedAt: new Date().toISOString(),
  };
  for (const [key, row] of balances)
    if (Date.parse(row.checkedAt) <= Date.now() - 300000) balances.delete(key);
  balances.set(id, read);
  return read;
}
export function invalidateBalance(account: Account) {
  balances.delete(account.id + "." + account.version);
}
export function recordCharge(
  account: Account,
  pricing: Awaited<ReturnType<typeof checkBalance>>,
  costMicros: number,
) {
  if (!costMicros) return;
  const id = account.id + "." + account.version;
  const cached = balances.get(id);
  if (cached !== pricing) {
    balances.delete(id);
    return;
  }
  if (cached.balance !== null)
    cached.balance = (Math.round(cached.balance * 1e6) - costMicros) / 1e6;
}
export function assertBalance(
  balance: number | null,
  prior: boolean,
  estimate: number,
) {
  const ready = keywordReadiness(prior, balance);
  if (ready !== "ready" || (balance !== null && balance * 1e6 < estimate))
    throw new WorkspaceError(
      409,
      balance === null ? "BALANCE_UNAVAILABLE" : "INSUFFICIENT_BALANCE",
    );
}
export async function marketFor(tx: Tx, scope: ProviderScope, market: Market) {
  validateMarket(market);
  const [row] = await tx
    .select()
    .from(markets)
    .where(
      and(
        matches(scope, markets),
        eq(markets.country, market.country),
        eq(markets.language, market.language),
      ),
    );
  return row;
}
export function inMarket(scope: ProviderScope, market: Market, domain: string) {
  return and(
    matches(scope, tasks),
    sql`input->>'domain'=${domain} AND ((input->>'country'=${market.country} AND input->>'language'=${market.language}) OR input->>'operation'='domain')`,
  );
}
export async function querySeeds(tx: Tx, scope: ProviderScope) {
  const rows = await tx
    .select({ key: searchDaily.key })
    .from(searchDaily)
    .innerJoin(propertyLinks, eq(searchDaily.linkId, propertyLinks.id))
    .where(
      and(
        matches(scope, propertyLinks),
        isNull(propertyLinks.unlinkedAt),
        eq(searchDaily.published, true),
        eq(searchDaily.report, "queries"),
      ),
    )
    .groupBy(searchDaily.key)
    .orderBy(desc(sql`sum(${searchDaily.impressions})`), searchDaily.key)
    .limit(20);
  return rows.map((r) => r.key);
}
export async function available(
  provider: KeywordProvider,
  site: Awaited<ReturnType<typeof siteForKeywords>>,
  account: Account | null,
  refresh: boolean,
) {
  const read = account ? await checkBalance(provider, account, refresh) : null;
  const balance = read?.balance ?? null;
  const readiness: KeywordDashboard["readiness"] = !site
    ? "site"
    : !site.verified
      ? "unverified"
      : !account
        ? "connection"
        : keywordReadiness(account.prior, balance);
  return { readiness, balance, balanceCheckedAt: read?.checkedAt ?? null };
}
export async function collision(
  tx: Tx,
  scope: ProviderScope,
  hashes: string[],
) {
  const [row] = await tx
    .select({ status: tasks.status })
    .from(tasks)
    .where(
      and(
        matches(scope, tasks),
        inArray(tasks.fingerprint, hashes),
        or(
          inArray(tasks.status, ["queued", "running", "pending"]),
          eq(tasks.status, "uncertain"),
        ),
      ),
    )
    .limit(1);
  if (row)
    throw new WorkspaceError(
      409,
      row.status === "uncertain" ? "KEYWORD_UNCERTAIN" : "KEYWORD_PENDING",
    );
}
