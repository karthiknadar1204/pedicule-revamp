import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import {
  normalizeKeywords,
  keywordQuote,
  keywordTrackLimit,
  keywordLocations,
  type KeywordInput,
  type KeywordQuote,
  type KeywordRequest,
  type ReportedKeyword,
  type KeywordDashboard,
  type CurrentUser,
} from "@repo/contracts";
import {
  keywordMarkets as markets,
  keywordTasks as tasks,
  type KeywordTask,
  type KeywordMarket,
} from "./keyword-schema";
import {
  canonical,
  day,
  defaultMarket,
  estimate,
  invalid,
  fingerprint,
  receipt,
  measurements,
  trackedRanks,
  validateMarket,
  cacheMatch,
  type Market,
} from "./keyword-rules";
import {
  marketFor,
  siteForKeywords,
  keywordAccount,
  available,
  querySeeds,
  collision,
  inMarket,
  checkBalance,
  assertBalance,
  type KeywordProvider,
  type Account,
} from "./keyword-store";
import { matches, type ProviderScope } from "./provider-targets";
import { spendingAccess } from "./provider-access";
import { required, WorkspaceError, type Tx } from "./tenant";
import type { Database } from "./index";

function requireAccount(account: Account | null): asserts account is Account {
  if (!account) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
}
function host(value: string) {
  const url = URL.parse(value.includes("://") ? value : "https://" + value);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    !url.hostname.includes(".") ||
    url.port ||
    url.username ||
    url.password
  )
    invalid();
  return url.hostname.replace(/^www\./, "");
}
export function addTerms(
  previous: KeywordMarket["tracked"],
  keywords: string[],
  date: Date,
) {
  const saved = new Map(previous.map((term) => [term.keyword, term]));
  for (const keyword of normalizeKeywords(keywords))
    if (!saved.has(keyword))
      saved.set(keyword, {
        keyword,
        id: randomUUID(),
        createdAt: date.toISOString(),
      });
  return [...saved.values()];
}
export function keywordService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string | undefined,
  provider: KeywordProvider,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const write = <T>(fn: (tx: Tx) => Promise<T>) => access("spend.write", fn);
  const account = (tx: Tx) => keywordAccount(tx, scope, vault);
  const owned = (id: string) => and(matches(scope, tasks), eq(tasks.id, id));
  async function projectMarket() {
    return access("reports.read", async (tx) => {
      const site = await siteForKeywords(tx, scope);
      return defaultMarket(site?.market ?? "", site?.language ?? "");
    });
  }
  async function report(
    selected: Market | null,
    credentials: boolean,
  ): Promise<KeywordDashboard> {
    const data = await access("reports.read", async (tx, role) => {
      const site = await siteForKeywords(tx, scope);
      const market = selected
        ? validateMarket(selected)
        : defaultMarket(site?.market ?? "", site?.language ?? "");
      const settings = await marketFor(tx, scope, market);
      const canManage = credentials && role === "owner";
      const credential = canManage ? await account(tx) : null;
      const rows = site
        ? await tx
            .select()
            .from(tasks)
            .where(inMarket(scope, market, site.domain))
            .orderBy(desc(tasks.createdAt))
        : [];
      const queries = site ? await querySeeds(tx, scope) : [];
      const [cost] = await tx
        .select({
          total: sql<string>`sum((${tasks.response}->>'costMicros')::bigint)`,
        })
        .from(tasks)
        .where(matches(scope, tasks));
      return {
        site,
        market,
        settings,
        canManage,
        credential,
        rows,
        queries,
        projectCostMicros: Number(cost?.total ?? 0),
      };
    });
    const { site, market, settings, canManage, credential, rows, queries } =
      data;
    const history = rows.flatMap((r) =>
      r.status === "complete" && r.response?.strength
        ? [{ ...r.response.strength, checkedAt: r.settledAt!.toISOString() }]
        : [],
    );
    const competitors = settings?.competitors ?? [];
    const scheduled =
      !!settings?.enabled &&
      (!canManage ||
        (credential?.id === settings.connectionId &&
          credential.version === settings.version));
    return {
      ...market,
      domain: site?.domain ?? null,
      canManage,
      ...(await available(provider, site, credential, false)),
      schedule: { enabled: scheduled, competitors },
      queries,
      tracked: trackedRanks(
        settings?.tracked ?? [],
        rows,
        competitors,
        new Date(),
      ),
      metrics: measurements(rows),
      strength: history,
      firstReferringAt:
        history.filter((s) => s.referringDomains > 0).at(-1)?.checkedAt ?? null,
      receipts: rows.map(receipt),
      projectCostMicros: data.projectCostMicros,
      costMicros: rows.reduce((n, r) => n + (r.response?.costMicros ?? 0), 0),
    };
  }
  async function track(
    input: Market & {
      tracked: boolean;
      keywords: string[];
      reported?: Map<string, Omit<ReportedKeyword, "source" | "recordedAt">>;
    },
  ) {
    const market = validateMarket(input),
      keywords = normalizeKeywords(input.keywords);
    if (!keywords.length || keywords.length > keywordTrackLimit) invalid();
    return write(async (tx) => {
      const prior = await marketFor(tx, scope, market);
      const tracked = input.tracked
        ? addTerms(prior?.tracked ?? [], keywords, new Date())
        : (prior?.tracked ?? []).filter(
            (item) => !keywords.includes(item.keyword),
          );
      for (const term of tracked) {
        const info = input.reported?.get(term.keyword);
        if (info)
          term.reported = {
            ...term.reported,
            ...info,
            source: "agent",
            recordedAt: new Date().toISOString(),
          };
      }
      await tx
        .insert(markets)
        .values({ ...scope, ...market, tracked })
        .onConflictDoUpdate({
          target: [
            markets.workspaceId,
            markets.projectId,
            markets.country,
            markets.language,
          ],
          set: { tracked },
        });
    });
  }
  async function schedule(
    input: Market & { enabled: boolean; competitors: string[] },
  ) {
    const market = validateMarket(input);
    const enabled = input.enabled,
      competitors = [...new Set(input.competitors.map(host))];
    return write(async (tx) => {
      const key = enabled ? await account(tx) : null;
      if (enabled) {
        requireAccount(key);
        if (!(await siteForKeywords(tx, scope))?.verified)
          throw new WorkspaceError(409, "SITE_UNVERIFIED");
      }
      const nextAt = enabled
        ? new Date((Math.floor(Date.now() / day) + 1) * day)
        : null;
      const fields = {
        enabled,
        competitors,
        connectionId: key?.id ?? null,
        version: key?.version ?? null,
        ownerId: enabled ? actor.id : null,
        nextAt,
      };
      await tx
        .insert(markets)
        .values({ ...scope, ...market, ...fields })
        .onConflictDoUpdate({
          target: [
            markets.workspaceId,
            markets.projectId,
            markets.country,
            markets.language,
          ],
          set: fields,
        });
    });
  }
  async function prepare(tx: Tx, raw: KeywordRequest) {
    const request = canonical(raw);
    const site = await siteForKeywords(tx, scope);
    if (!site?.verified) throw new WorkspaceError(409, "SITE_UNVERIFIED");
    const key = await account(tx);
    requireAccount(key);
    const { fresh, keywords, ...rest } = request;
    const rank = request.operation === "rank";
    const selected = rank ? await marketFor(tx, scope, request) : null;
    if (
      rank &&
      !keywords.every((k) => selected?.tracked.some((t) => t.keyword === k))
    )
      invalid();
    const inputs: KeywordInput[] = (
      rank ? keywords.map((k) => [k]) : [keywords]
    ).map((terms) => ({
      ...rest,
      keywords: terms,
      domain: site.domain,
      tag: randomUUID(),
      sweep: rank && request.depth === 100,
    }));
    for (const input of inputs) {
      try {
        provider.keywordPlan(input);
      } catch {
        invalid();
      }
    }
    return { key, request, inputs, fresh };
  }
  async function cached(tx: Tx, inputs: KeywordInput[], fresh: boolean) {
    const first = inputs[0]!;
    if (fresh || first.operation === "rank" || first.operation === "live")
      return;
    const now = new Date();
    const rows = await tx
      .select()
      .from(tasks)
      .where(
        and(
          matches(scope, tasks),
          eq(tasks.status, "complete"),
          eq(tasks.fingerprint, fingerprint(first)),
          gte(tasks.settledAt, new Date(now.getTime() - 30 * day)),
        ),
      )
      .orderBy(desc(tasks.settledAt));
    return rows.find((r) => cacheMatch(r, first, now));
  }
  function sign(quote: KeywordQuote, key: Account, domain: string) {
    const body = keywordQuote.parse({ ...quote, signature: "" });
    return createHmac("sha256", Buffer.from(vault!, "base64"))
      .update(
        JSON.stringify([
          "keyword-quote",
          scope.workspaceId,
          scope.projectId,
          actor.id,
          domain,
          key.id,
          key.version,
          body,
        ]),
      )
      .digest("base64url");
  }
  async function quote(raw: KeywordRequest) {
    const { key, request, inputs, hit } = await access(
      "spend.read",
      async (tx) => {
        const plan = await prepare(tx, raw);
        const hit = await cached(tx, plan.inputs, plan.fresh);
        if (!hit) await collision(tx, scope, plan.inputs.map(fingerprint));
        return { ...plan, hit };
      },
    );
    const pricing = hit ? null : await checkBalance(provider, key, false);
    const costMicros = pricing
      ? inputs.reduce((n, input) => n + estimate(input, pricing.rates), 0)
      : 0;
    if (pricing) assertBalance(pricing.balance, key.prior, costMicros);
    const payload = {
      id: randomUUID(),
      receiptIds: hit ? [hit.id] : inputs.map((i) => i.tag),
      request,
      cached: !!hit,
      count: hit ? 0 : inputs.length,
      costMicros,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      signature: "",
    };
    return { ...payload, signature: sign(payload, key, inputs[0]!.domain) };
  }
  async function enqueue(
    tx: Tx,
    quote: KeywordQuote,
    source: "manual" | "research",
  ) {
    const { inputs, key, fresh } = await prepare(tx, quote.request);
    const signature = sign(quote, key, inputs[0]!.domain);
    if (
      Buffer.byteLength(signature) !== Buffer.byteLength(quote.signature) ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(quote.signature))
    )
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    const previous = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(matches(scope, tasks), inArray(tasks.id, quote.receiptIds)));
    if (!quote.cached && previous.length === inputs.length) return;
    if (!(Date.parse(quote.expiresAt) > Date.now()))
      throw new WorkspaceError(409, "QUOTE_EXPIRED");
    const hit = await cached(tx, inputs, fresh);
    if (quote.cached && hit?.id === quote.receiptIds[0]) return;
    if (hit || quote.cached || inputs.length !== quote.count)
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    await collision(tx, scope, inputs.map(fingerprint));
    await tx.insert(tasks).values(
      inputs.map((input, i) => {
        const id = quote.receiptIds[i]!;
        return {
          ...scope,
          id,
          input: {
            ...input,
            tag: id,
            maxCostMicros: quote.costMicros / inputs.length,
          },
          fingerprint: fingerprint(input),
          requesterId: actor.id,
          connectionId: key.id,
          version: key.version,
          source,
          status: "queued" as const,
          nextAt: new Date(),
        };
      }),
    );
  }
  async function runMany(quotes: KeywordQuote[]) {
    return write(async (tx) => {
      for (const quote of quotes) await enqueue(tx, quote, "manual");
    });
  }
  async function get(id: string) {
    return access("spend.read", async (tx) =>
      required((await tx.select().from(tasks).where(owned(id)))[0]),
    );
  }
  async function collect(id: string) {
    await write(async (tx) => {
      const [row] = await tx.select().from(tasks).where(owned(id));
      if (required(row).status === "pending")
        await tx.update(tasks).set({ nextAt: new Date() }).where(owned(id));
    });
  }
  async function resolve(id: string, providerId: string | null) {
    const task = await get(id);
    if (task.status !== "uncertain")
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    let next: Partial<KeywordTask> = {
      status: "closed",
      reason: "reviewed",
      settledAt: new Date(),
    };
    if (providerId) {
      if (task.input.operation !== "rank") invalid();
      const key = await access("spend.read", account);
      requireAccount(key);
      if (task.connectionId !== key.id || task.version !== key.version)
        throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
      const response = await provider.pollRank(
        key.key,
        providerId,
        task.response?.costMicros ?? 0,
        task.input.sweep,
        task.input.tag,
      );
      if (response.id !== providerId || response.status !== "complete")
        invalid();
      next = { status: "pending", nextAt: new Date(), response, reason: null };
    }
    await write(async (tx) => {
      const [changed] = await tx
        .update(tasks)
        .set(next)
        .where(and(owned(id), eq(tasks.status, "uncertain")))
        .returning({ id: tasks.id });
      if (!changed) throw new WorkspaceError(409, "QUOTE_CHANGED");
    });
  }
  async function balance() {
    const key = await access("spend.read", account);
    requireAccount(key);
    return checkBalance(provider, key, true);
  }
  async function suggest(input: {
    seed: string;
    modifiers: string[];
    language: string;
  }) {
    await access("reports.read", async () => true);
    if (
      !Object.values(keywordLocations).some((m) =>
        m.languages.includes(input.language),
      )
    )
      invalid();
    return {
      keywords: await provider.suggestKeywords(
        input.seed,
        input.modifiers,
        input.language,
      ),
    };
  }
  return {
    projectMarket,
    dashboard: (market: Market | null) => report(market, true),
    recorded: (market: Market | null) => report(market, false),
    quote,
    run: (quote: KeywordQuote) => runMany([quote]),
    runMany,
    queueResearch: (tx: Tx, quote: KeywordQuote) =>
      enqueue(tx, quote, "research"),
    track,
    schedule,
    balance,
    collect,
    resolve,
    suggest,
  };
}
