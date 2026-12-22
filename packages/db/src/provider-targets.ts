import {
  priceVersion,
  quoteCost,
  type CostBreakdown,
  type ProviderConnection,
  type ProviderTarget,
  type QuoteInput,
  type SpendQuote,
} from "@repo/contracts";
import { and, eq, inArray, sql, type SQLWrapper } from "drizzle-orm";
import { marketRules, priceVersions } from "./provider-schema";
import { promptSets, revisions, setMembers } from "./library-schema";
import { required, WorkspaceError, type Tx } from "./tenant";

export type ProviderScope = { workspaceId: string; projectId: string };

export function matches(
  scope: ProviderScope,
  table: { workspaceId: SQLWrapper; projectId: SQLWrapper },
) {
  return and(
    eq(table.workspaceId, scope.workspaceId),
    eq(table.projectId, scope.projectId),
  );
}

const direct = [
  {
    id: "nano",
    assistant: "GPT-5.4 nano",
    model: "gpt-5.4-nano-2026-03-17",
    rate: "nano-2026-03-17-v1",
  },
  {
    id: "mini",
    assistant: "GPT-5.4 mini",
    model: "gpt-5.4-mini-2026-03-17",
    rate: "mini-2026-03-17-v1",
  },
];
export const directModels = direct.map((item) => item.model);

export async function targets(
  tx: Tx,
  scope: ProviderScope,
): Promise<ProviderTarget[]> {
  const disabled = await tx
    .select()
    .from(marketRules)
    .where(matches(scope, marketRules))
    .orderBy(marketRules.market);
  const prices = await tx
    .select()
    .from(priceVersions)
    .where(
      inArray(
        priceVersions.id,
        direct.map((item) => item.rate),
      ),
    );
  const common = {
    capabilityVersion: 1,
    languages: ["en"],
    markets: [
      "India",
      "Canada",
      "United States",
      "United Kingdom",
      "Australia",
    ],
    capabilities: {
      text: false,
      inlineCitations: false,
      sources: false,
      queries: false,
      location: false,
    },
  };
  const catalog = direct.map(
    ({ id, assistant, model, rate }): ProviderTarget => {
      const row = prices.find((p) => p.id === rate && p.targetId === id);
      return {
        ...common,
        id,
        assistant,
        channel: "api",
        supplier: "openai",
        model,
        login: "api-key",
        search: false,
        capabilities: { ...common.capabilities, text: true },
        disabledMarkets: disabled
          .filter((rule) => rule.targetId === id)
          .map((rule) => rule.market),
        unavailable: row ? null : "No active price for this model.",
        price: row ? priceVersion.parse({ id: row.id, ...row.rates }) : null,
      };
    },
  );
  return [
    ...catalog,
    {
      ...common,
      id: "router",
      assistant: "OpenRouter",
      channel: "router",
      supplier: "openrouter",
      model: "openai/gpt-5.4-mini",
      login: "api-key",
      search: false,
      disabledMarkets: [],
      price: null,
      unavailable: "Routing and tool prices have no verified hard cap.",
    },
    {
      ...common,
      id: "app",
      assistant: "ChatGPT",
      channel: "app",
      supplier: "openai",
      model: "Web app",
      login: "signed-out",
      search: true,
      disabledMarkets: [],
      price: null,
      unavailable: "App observation and location evidence are untested.",
    },
  ];
}

function excluded(
  target: ProviderTarget,
  plan: QuoteInput,
  market: string,
  connection: ProviderConnection | null,
) {
  if (target.unavailable) return target.unavailable;
  if (!target.markets.includes(market)) return "Market unsupported";
  if (target.disabledMarkets.includes(market)) return "Market disabled";
  if (!target.languages.includes(plan.language)) return "Language unsupported";
  if (
    connection &&
    (connection.supplier !== target.supplier ||
      !connection.verifiedModels.includes(target.model))
  )
    return "Connection has no access to this model";
  return null;
}

export type Estimate = Omit<SpendQuote, "id" | "expiresAt">;
export async function estimate(
  tx: Tx,
  scope: ProviderScope,
  plan: QuoteInput,
  connection: ProviderConnection | null,
): Promise<Estimate> {
  const [set] = await tx
    .select({ version: promptSets.version, context: promptSets.context })
    .from(promptSets)
    .where(and(matches(scope, promptSets), eq(promptSets.id, plan.setId)));
  const { version, context } = required(set);
  const questions = await tx
    .select({
      productId: sql<string>`${revisions.data}->>'productId'`,
      language: sql<string>`${revisions.data}->>'language'`,
      bytes: sql<number>`octet_length(${revisions.data}->>'text')`,
    })
    .from(setMembers)
    .innerJoin(
      revisions,
      and(
        matches(scope, revisions),
        eq(revisions.promptId, setMembers.promptId),
        eq(revisions.revision, setMembers.revision),
      ),
    )
    .where(and(matches(scope, setMembers), eq(setMembers.setId, plan.setId)));
  const products = context.products
    .filter((p) => questions.some((q) => q.productId === p.id))
    .map((p) => p.name);
  const catalog = await targets(tx, scope);
  const selected = plan.targetIds.map((id) =>
    required(catalog.find((t) => t.id === id)),
  );
  const count = questions.length * plan.repeats;
  const languageMismatch = questions.some(
    (q) => q.language.split("-")[0]?.toLowerCase() !== plan.language,
  );
  const oversized = questions.some((q) => q.bytes > plan.inputTokens);
  const coverage = selected.flatMap((target) =>
    plan.markets.map((market) => {
      const reason =
        excluded(target, plan, market, connection) ??
        (languageMismatch
          ? "Question language mismatch"
          : oversized
            ? "Question exceeds the conservative input limit"
            : null);
      return {
        targetId: target.id,
        market,
        count,
        reason,
        cost: quoteCost(target, plan, reason ? 0 : count),
      };
    }),
  );
  const cost: CostBreakdown = quoteCost(required(selected[0]), plan, 0);
  let eligible = 0;
  for (const item of coverage) {
    if (item.reason) continue;
    eligible += item.count;
    for (const key of Object.keys(cost) as (keyof CostBreakdown)[]) {
      cost[key] += item.cost[key];
      if (!Number.isSafeInteger(cost[key]))
        throw new WorkspaceError(400, "INVALID_INPUT");
    }
  }
  return {
    plan,
    products,
    setVersion: version,
    targets: selected,
    coverage,
    cost,
    currency: "USD",
    connectionVersion: connection?.version ?? null,
    connectionMask: connection?.masked ?? null,
    planned: count * coverage.length,
    eligible,
  };
}
