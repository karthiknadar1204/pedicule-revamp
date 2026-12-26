import { z } from "zod/mini";
import {
  automationModels,
  defaultAutomationModel,
  defaultUtilityModel,
  type AutomationModel,
  type ModelRoute,
} from "./model-routing";
import type { ProviderTarget } from "./providers";
import { resourceId } from "./workspaces";

export const roleLabels = {
  onboarding: "Website profile and question suggestions",
  assessment: "Sentiment and recommendations",
  extractor: "Source extraction",
  researcher: "Market research and topic discovery",
  judge: "Question judgments",
  planner: "Article planning",
  writer: "Article writing",
  patcher: "Editorial repairs",
  illustrator: "Illustration and SVG artwork",
} as const;
export const modelRoles = ["onboarding", "assessment"] as const;
export type ModelRole = (typeof modelRoles)[number];
export const executionRoles = [
  "extractor",
  "researcher",
  "judge",
  "planner",
  "writer",
  "patcher",
  "illustrator",
] as const;
export type ExecutionRole = (typeof executionRoles)[number];
export const allRoles = [...modelRoles, ...executionRoles];
export type AutomationRole = (typeof allRoles)[number];
export const modelEfforts = ["low", "medium", "high"] as const;
export type ModelEffort = (typeof modelEfforts)[number];

export function defaultEffort(role: ExecutionRole): ModelEffort {
  return role === "planner" || role === "writer" ? "medium" : "low";
}
export function utilityRole(role: AutomationRole): role is ModelRole {
  return role === "assessment" || role === "onboarding";
}

export function supportsRole(role: AutomationRole, model: AutomationModel) {
  if (model.supplier === "typesafe") return role === "judge";
  if (utilityRole(role))
    return ["openai", "anthropic", "google"].includes(model.supplier);
  return role !== "researcher" || model.search;
}

export function defaultModel(role: AutomationRole) {
  return utilityRole(role) ? defaultUtilityModel : defaultAutomationModel;
}
const selection = z.strictObject({
  connectionId: resourceId,
  model: z.string().check(z.minLength(1), z.maxLength(160)),
});
const choice = z.strictObject({
  primary: selection,
  fallback: z.optional(selection),
  effort: z.optional(z.enum(modelEfforts)),
});
export const modelSelections = z.partialRecord(z.enum(allRoles), choice);
export const modelSettings = z.strictObject({
  version: z.int().check(z.nonnegative()),
  roles: modelSelections,
});
export type ModelSettings = z.infer<typeof modelSettings>;
export type ModelSelection = z.infer<typeof selection>;
export type ModelPin = ModelRoute & { connectionId: string; version: number };
export function utilityTarget(
  t: Pick<ProviderTarget, "channel" | "model" | "supplier" | "search">,
) {
  return (
    t.channel === "api" &&
    !t.search &&
    ["openai", "anthropic", "google"].includes(t.supplier) &&
    automationModels.some(
      (m) => m.model === t.model && m.supplier === t.supplier,
    )
  );
}
