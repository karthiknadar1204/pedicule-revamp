import { isRouter, routerModel } from "./monitoring-endpoints";
import type { RouteSupplier } from "./providers";

export type ModelRoute = { supplier: RouteSupplier; model: string };
export type AutomationModel = ModelRoute & {
  label: string;
  search: boolean;
  vision: boolean;
  batch: boolean;
  input: number;
  output: number;
  cached: number;
  searchMicros: number;
};

export const defaultAutomationModel = {
  supplier: "openai",
  model: "gpt-5.4-mini-2026-03-17",
} as const satisfies ModelRoute;
export const defaultUtilityModel = {
  supplier: "openai",
  model: "gpt-5.4-nano-2026-03-17",
} as const satisfies ModelRoute;

const mini = {
  ...defaultAutomationModel,
  label: "GPT-5.4 mini",
  search: true,
  vision: true,
  batch: true,
  input: 750,
  output: 4500,
  cached: 75,
  searchMicros: 10_000,
} as const;
const routedMini = {
  ...mini,
  model: routerModel,
  batch: false,
};
const flashPriceChange = Date.parse("2027-01-01T00:00:00Z");

export const jevModel = {
  supplier: "typesafe",
  model: "jev-latest",
  label: "Jev",
  search: false,
  vision: false,
  batch: false,
  input: 42,
  output: 0,
  cached: 42,
  searchMicros: 0,
} as const satisfies AutomationModel;

export const automationModels: readonly AutomationModel[] = [
  mini,
  {
    ...mini,
    ...defaultUtilityModel,
    label: "GPT-5.4 nano",
    input: 200,
    output: 1250,
    cached: 20,
  },
  {
    supplier: "anthropic",
    model: "claude-haiku-4-5-20251001",
    label: "Claude Haiku 4.5",
    search: true,
    vision: true,
    batch: false,
    input: 1000,
    output: 5000,
    cached: 100,
    searchMicros: 10_000,
  },
  {
    supplier: "anthropic",
    model: "claude-sonnet-4-6",
    label: "Claude Sonnet 4.6",
    search: true,
    vision: true,
    batch: false,
    input: 3000,
    output: 15_000,
    cached: 300,
    searchMicros: 10_000,
  },
  {
    supplier: "google",
    model: "gemini-3.1-flash-lite",
    label: "Gemini 3.1 Flash-Lite",
    search: true,
    vision: true,
    batch: false,
    input: 250,
    output: 1500,
    cached: 25,
    searchMicros: 14_000,
  },
  {
    supplier: "google",
    model: "gemini-3.6-flash",
    label: "Gemini 3.6 Flash",
    search: true,
    vision: true,
    batch: false,
    get input() {
      return Date.now() < flashPriceChange ? 750 : 1500;
    },
    get output() {
      return Date.now() < flashPriceChange ? 3750 : 7500;
    },
    get cached() {
      return Date.now() < flashPriceChange ? 75 : 150;
    },
    searchMicros: 14_000,
  },
  { ...routedMini, supplier: "openrouter", search: false },
  { ...routedMini, supplier: "concentrate" },
  { ...routedMini, supplier: "merge" },
];

export const executionModels: readonly AutomationModel[] = [
  ...automationModels,
  jevModel,
];

export function automationModel(route: ModelRoute): AutomationModel {
  const model = executionModels.find(
    (m) => m.supplier === route.supplier && m.model === route.model,
  );
  if (!model) throw new Error("Unsupported automation model");
  return model;
}

export function modelCost(
  route: ModelRoute,
  usage: {
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    searches: number;
    billedMicros?: unknown;
  },
  batch: boolean,
) {
  const rates = automationModel(route);
  const { inputTokens, outputTokens, cachedTokens, searches } = usage;
  if (
    ![inputTokens, outputTokens, cachedTokens, searches].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    cachedTokens > inputTokens ||
    (batch && !rates.batch) ||
    (searches && !rates.search)
  )
    throw new Error("Invalid model usage");
  const tokens =
    (inputTokens - cachedTokens) * rates.input +
    cachedTokens * rates.cached +
    outputTokens * rates.output;
  const charged = usage.billedMicros;
  if (
    charged !== undefined &&
    (typeof charged !== "number" ||
      !Number.isSafeInteger(charged) ||
      charged < 0 ||
      !isRouter(route.supplier))
  )
    throw new Error("Invalid routed cost");
  const micros =
    (charged ?? Math.ceil(tokens / (batch ? 2000 : 1000))) +
    rates.searchMicros * searches;
  if (!Number.isSafeInteger(tokens) || !Number.isSafeInteger(micros))
    throw new Error("Invalid model usage");
  return micros;
}

const schemaConstraints = new Set([
  "pattern",
  "minLength",
  "maxLength",
  "multipleOf",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "uniqueItems",
]);
const claudeConstraints = new Set([
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
]);

export function portableSchema(
  raw: unknown,
  claude: boolean,
): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("Invalid schema");
  const schema = raw as Record<string, unknown>;
  const rules: string[] = [];
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "properties" || key === "$defs" || key === "definitions") {
      result[key] = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(
          ([name, child]) => [name, portableSchema(child, claude)],
        ),
      );
    } else if (key === "items") {
      result[key] = portableSchema(value, claude);
    } else if (key === "anyOf" && Array.isArray(value)) {
      result[key] = value.map((item) => portableSchema(item, claude));
    } else if (
      schemaConstraints.has(key) ||
      (claude && claudeConstraints.has(key))
    ) {
      rules.push(key + "=" + JSON.stringify(value));
    } else {
      result[key] = value;
    }
  }
  if (rules.length)
    result.description = [schema.description, ...rules]
      .filter(Boolean)
      .join(". ");
  return result;
}

export function routedCostMicros(
  supplier: RouteSupplier,
  usage: Record<string, unknown>,
  routing: unknown,
): number | undefined {
  if (!isRouter(supplier) || usage.cost == null) return;
  const fee =
    supplier === "merge" &&
    routing &&
    typeof routing === "object" &&
    "merge_fee_usd" in routing
      ? routing.merge_fee_usd
      : 0;
  if (
    typeof fee !== "number" ||
    fee < 0 ||
    typeof usage.cost !== "number" ||
    usage.cost < 0
  )
    throw new Error("Invalid routed cost");
  const micros = Math.ceil((usage.cost + fee) * 1_000_000);
  if (!Number.isSafeInteger(micros)) throw new Error("Invalid routed cost");
  return micros;
}
