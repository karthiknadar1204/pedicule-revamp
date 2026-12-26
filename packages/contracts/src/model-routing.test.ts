import { expect, test } from "bun:test";
import {
  automationModel,
  automationModels,
  defaultAutomationModel,
  defaultUtilityModel,
  modelCost,
  portableSchema,
  routedCostMicros,
} from "./model-routing";
import { monitoringProtocol, routerModel } from "./monitoring-endpoints";

test("catalog routes resolve only as supplier and model pairs", () => {
  const seen = new Set<string>();
  for (const entry of automationModels) {
    expect(automationModel(entry)).toBe(entry);
    expect(monitoringProtocol(entry.supplier, entry.model)).toBeTruthy();
    seen.add(entry.supplier + "/" + entry.model);
  }
  expect(seen.size).toBe(automationModels.length);
  expect(() =>
    automationModel({ supplier: "openai", model: routerModel }),
  ).toThrow();
  expect(() =>
    automationModel({
      supplier: "google",
      model: defaultAutomationModel.model,
    }),
  ).toThrow();
});

test("usage charges account for cache reads, separate searches and eligible batches", () => {
  const credits = {
    inputTokens: 1000,
    cachedTokens: 500,
    outputTokens: 1000,
    searches: 1,
  };
  expect(modelCost(defaultAutomationModel, credits, false)).toBe(14_913);
  expect(modelCost(defaultUtilityModel, credits, false)).toBe(11_360);
  expect(
    modelCost(defaultAutomationModel, { ...credits, searches: 0 }, true),
  ).toBe(2_457);
  const claude = { supplier: "anthropic", model: "claude-sonnet-4-6" } as const;
  expect(modelCost(claude, credits, false)).toBe(26_650);
  expect(() => modelCost(claude, credits, true)).toThrow();
  expect(() =>
    modelCost(claude, { ...credits, cachedTokens: 1001 }, false),
  ).toThrow();
  expect(() =>
    modelCost(
      claude,
      { ...credits, outputTokens: Number.MAX_SAFE_INTEGER },
      false,
    ),
  ).toThrow();
  expect(() =>
    modelCost(claude, { ...credits, billedMicros: 0 }, false),
  ).toThrow();
});

test("router costs use provider receipts and avoid counting the same tokens twice", () => {
  const credits = {
    inputTokens: 1000,
    cachedTokens: 500,
    outputTokens: 2000,
    searches: 0,
  };
  const usage = { cost: 0.0032 };
  const fee = { merge_fee_usd: 0.00016 };
  const billedMicros = routedCostMicros("merge", usage, fee);
  expect(billedMicros).toBe(3360);
  expect(
    modelCost(
      { supplier: "merge", model: routerModel },
      { ...credits, billedMicros, searches: 1 },
      false,
    ),
  ).toBe(13360);
  expect(routedCostMicros("openrouter", usage, fee)).toBe(3200);
  expect(routedCostMicros("openrouter", { cost: 0 }, null)).toBe(0);
  expect(routedCostMicros("openrouter", {}, null)).toBeUndefined();
  expect(routedCostMicros("openai", usage, null)).toBeUndefined();
  expect(() =>
    routedCostMicros("merge", usage, { merge_fee_usd: -0.0001 }),
  ).toThrow();
  expect(() =>
    routedCostMicros("openrouter", { cost: Infinity }, null),
  ).toThrow();
});

test("schema adaptation preserves property names and communicates unenforced bounds", () => {
  const raw = {
    type: "object",
    required: ["minimum"],
    properties: {
      minimum: {
        type: "array",
        minItems: 2,
        items: { type: "integer", minimum: 1 },
      },
    },
    additionalProperties: false,
  };
  expect(portableSchema(raw, true)).toMatchObject({
    required: ["minimum"],
    properties: {
      minimum: {
        description: "minItems=2",
        items: { type: "integer", description: "minimum=1" },
      },
    },
    additionalProperties: false,
  });
  expect(portableSchema(raw, false)).toEqual(raw);
  expect(raw.properties.minimum.minItems).toBe(2);
});
