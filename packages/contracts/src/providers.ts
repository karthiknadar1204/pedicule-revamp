import { z } from "zod/mini";
import { setSummary } from "./library";
import { item } from "./text";
import { resourceId } from "./workspaces";

const count = z.int().check(z.nonnegative());
const positive = z.int().check(z.positive());
const range = (min: number, max: number) =>
  z.int().check(z.gte(min), z.lte(max));
const date = z.iso.datetime({ offset: true });
const currency = z.literal("USD");
const targetId = item(120);
const market = item(120);
const language = item(35);
const model = item(160);
const key = z.string().check(z.regex(/^[!-~]{16,512}$/));

export const funding = z.enum(["trial", "managed", "customer"]);
export const supplier = z.enum([
  "openai",
  "anthropic",
  "google",
  "perplexity",
  "openrouter",
  "concentrate",
  "merge",
  "dataforseo",
  "typesafe",
]);
export const routeSupplier = supplier;
export type RouteSupplier = z.infer<typeof routeSupplier>;

const fees = {
  input: count,
  output: count,
  search: count,
  observation: count,
  judgment: count,
  rendering: count,
};

export const priceVersion = z.object({ id: item(120), currency, ...fees });
export const observationRoute = z.object({
  id: targetId,
  assistant: item(160),
  channel: z.enum(["api", "router", "app"]),
  supplier: routeSupplier,
  model,
  login: z.enum(["api-key", "signed-out", "unknown"]),
  search: z.boolean(),
  capabilityVersion: positive,
});
export type ObservationRoute = z.infer<typeof observationRoute>;
export const providerTarget = z.object({
  ...observationRoute.shape,
  customerOnly: z.optional(z.boolean()),
  markets: z.array(market),
  languages: z.array(language),
  disabledMarkets: z.array(market),
  capabilities: z.object({
    text: z.boolean(),
    inlineCitations: z.boolean(),
    sources: z.boolean(),
    queries: z.boolean(),
    location: z.boolean(),
  }),
  unavailable: z.nullable(item(500)),
  price: z.nullable(priceVersion),
});

export const connectionInput = z.strictObject({ supplier, key });
export const verifyInput = z.strictObject({
  version: positive,
  targetId: z.optional(targetId),
});
export const rotateInput = z.strictObject({ ...verifyInput.shape, key });
export const versionInput = z.strictObject({ version: positive });
export const providerConnection = z.strictObject({
  id: resourceId,
  projectId: resourceId,
  ownerId: item(255),
  supplier,
  version: positive,
  masked: item(120),
  status: z.enum(["unverified", "verified", "revoked"]),
  verifiedModels: z.array(model),
  updatedAt: date,
});

function distinct(values: string[]) {
  return (
    new Set(values.map((value) => value.toLowerCase())).size === values.length
  );
}

export const marketInput = z.strictObject({ market, enabled: z.boolean() });
export const topicVariation = z.strictObject({
  topicId: resourceId,
  buyerId: resourceId,
  productId: resourceId,
  count: range(1, 20),
});
export type TopicVariation = z.infer<typeof topicVariation>;
export function supportsTarget(
  connection: Pick<
    ProviderConnection,
    "status" | "supplier" | "verifiedModels"
  >,
  target: ObservationRoute,
) {
  return (
    connection.status === "verified" &&
    connection.supplier === target.supplier &&
    connection.verifiedModels.includes(target.model) &&
    (target.channel !== "router" ||
      !target.search ||
      connection.verifiedModels.includes("search:" + target.model))
  );
}

export const quoteInput = z
  .strictObject({
    setId: z.optional(resourceId),
    purpose: z.optional(z.literal("onboarding")),
    variation: z.optional(topicVariation),
    targetIds: z
      .array(targetId)
      .check(z.minLength(1), z.maxLength(1000), z.refine(distinct)),
    markets: z
      .array(market)
      .check(z.minLength(1), z.maxLength(8), z.refine(distinct)),
    language,
    repeats: range(1, 13),
    inputTokens: range(1024, 16_384),
    outputTokens: range(128, 4096),
    retries: range(0, 2),
    judgment: z.boolean(),
    rendering: z.boolean(),
    funding: z._default(z.literal("customer"), "customer"),
    connectionId: resourceId,
    targetConnections: z.optional(z.record(targetId, resourceId)),
  })
  .check(
    z.refine(({ targetConnections, targetIds, connectionId }) => {
      if (!targetConnections) return true;
      const overrides = Object.entries(targetConnections);
      return (
        overrides.length > 0 &&
        overrides.every(
          ([target, key]) =>
            targetIds.indexOf(target) > 0 &&
            key.toLowerCase() !== connectionId.toLowerCase(),
        )
      );
    }),
    z.refine((plan) =>
      plan.purpose === "onboarding"
        ? !plan.setId &&
          plan.targetIds.length === 1 &&
          plan.markets.length === 1 &&
          plan.repeats === 1 &&
          plan.retries === 0 &&
          !plan.judgment &&
          !plan.rendering &&
          plan.language === "en" &&
          plan.inputTokens === 8192 &&
          plan.outputTokens === (plan.variation ? 3072 : 1800)
        : !!plan.setId && !plan.variation,
    ),
  );

export const costBreakdown = z.object({
  ...fees,
  retries: count,
  total: count,
});
export const coverage = z.object({
  targetId,
  market,
  count,
  reason: z.nullable(item(500)),
  cost: costBreakdown,
});
export const spendQuote = z.object({
  id: resourceId,
  plan: quoteInput,
  products: z.array(item(120)),
  setVersion: z.nullable(positive),
  website: z.optional(z.string()),
  targets: z.array(providerTarget),
  connectionVersion: z.nullable(positive),
  connectionMask: z.nullable(item(120)),
  targetConnections: z.optional(
    z.record(
      targetId,
      z.object({
        id: resourceId,
        version: positive,
        masked: item(120),
      }),
    ),
  ),
  planned: count,
  eligible: count,
  coverage: z.array(coverage),
  cost: costBreakdown,
  expiresAt: date,
  currency,
});

export const reserveInput = z.strictObject({
  requestKey: resourceId,
  eligible: positive,
});
export const spendHold = z.object({
  id: resourceId,
  quoteId: resourceId,
  requestKey: resourceId,
  funding,
  amountMicros: count,
  units: positive,
  status: z.enum(["reserved", "running", "released", "settled"]),
  createdAt: date,
  expiresAt: date,
});
const utilitySelection = z.object({
  targetId: z.string(),
  connectionId: resourceId,
});
export const providerState = z.object({
  automation: z.optional(
    z.object({
      onboarding: z.optional(utilitySelection),
      assessment: z.optional(utilitySelection),
    }),
  ),
  targets: z.array(providerTarget),
  connections: z.array(providerConnection),
  usage: z.object({
    period: z.string(),
    spentMicros: count,
    spentUnits: count,
  }),
  holds: z.array(spendHold),
  sets: z.array(setSummary),
  vaultReady: z.boolean(),
});

export type Funding = z.infer<typeof funding>;
export type Supplier = z.infer<typeof supplier>;
export type PriceVersion = z.infer<typeof priceVersion>;
export type ProviderTarget = z.infer<typeof providerTarget>;
export type ConnectionInput = z.infer<typeof connectionInput>;
export type VerifyInput = z.infer<typeof verifyInput>;
export type RotateInput = z.infer<typeof rotateInput>;
export type VersionInput = z.infer<typeof versionInput>;
export type ProviderConnection = z.infer<typeof providerConnection>;
export type MarketInput = z.infer<typeof marketInput>;
export type QuoteInput = z.infer<typeof quoteInput>;
export type CostBreakdown = z.infer<typeof costBreakdown>;
export type Coverage = z.infer<typeof coverage>;
export type SpendQuote = z.infer<typeof spendQuote>;
export type ReserveInput = z.infer<typeof reserveInput>;
export type SpendHold = z.infer<typeof spendHold>;
export type ProviderState = z.infer<typeof providerState>;

type Volume = Pick<SpendQuote, "plan" | "planned" | "eligible">;

function canRunPlan({ plan, planned }: Volume) {
  return (
    planned > 0 &&
    planned <= 1000 &&
    planned % (plan.targetIds.length * plan.repeats * plan.markets.length) ===
      0 &&
    plan.repeats <= 13 &&
    !plan.retries &&
    !plan.judgment &&
    !plan.rendering &&
    plan.language === "en"
  );
}

export function canRunQuote(quote: Volume) {
  return quote.planned === quote.eligible && canRunPlan(quote);
}

export function canRunManualQuote(
  quote: Volume & Pick<SpendQuote, "coverage" | "targets">,
) {
  if (quote.planned === quote.eligible) return canRunQuote(quote);
  const { eligible, planned, coverage, targets } = quote;
  if (!canRunPlan(quote) || eligible <= 0 || eligible >= planned) return false;
  return targets.every((target) => {
    if (target.unavailable || !target.price) return false;
    const pairs = coverage.filter((c) => c.targetId === target.id);
    return (
      pairs.some((c) => c.reason === null) &&
      pairs.every(
        ({ reason, market }) =>
          reason === null ||
          target.disabledMarkets.includes(market) ||
          !target.markets.includes(market),
      )
    );
  });
}
