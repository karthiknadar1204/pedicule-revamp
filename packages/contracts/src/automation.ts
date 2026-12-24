import { z } from "zod/mini";
import { automationModels, type ModelRoute } from "./model-routing";
import type { ProviderTarget } from "./providers";
import { resourceId } from "./workspaces";

export const roleLabels = {
  onboarding: "Question suggestions",
  assessment: "Sentiment and recommendations",
  discovery: "Business and topic discovery",
  research: "Web research",
  extraction: "Fact extraction",
  planning: "Article planning",
  writing: "Article writing",
  judging: "Topic, evidence and editorial review",
  repair: "Editorial repairs",
  design: "Page design and edits",
  visual: "Visual review",
} as const;
export type ModelRole = keyof typeof roleLabels;
export const modelRoles = Object.keys(roleLabels) as ModelRole[];
export const analysisRoles = [
  "discovery",
  "research",
  "extraction",
  "planning",
  "judging",
  "repair",
] as const;
export const pageRoles = ["design", "visual"] as const;
const selection = z.strictObject({
  connectionId: resourceId,
  model: z.string().check(z.minLength(1), z.maxLength(160)),
});
const choice = z.strictObject({
  primary: selection,
  fallback: z.optional(selection),
});
export const modelSelections = z.partialRecord(z.enum(modelRoles), choice);
export const modelSettings = z.strictObject({
  version: z.int().check(z.nonnegative()),
  roles: modelSelections,
});
export type ModelSettings = z.infer<typeof modelSettings>;
export type ModelSelection = z.infer<typeof selection>;
export type ModelPin = ModelRoute & { connectionId: string; version: number };
export type ModelPins = Partial<Record<ModelRole, ModelPin[]>>;
export function isUtility(role: ModelRole) {
  return role === "onboarding" || role === "assessment";
}
export function utilityTarget(
  t: Pick<ProviderTarget, "channel" | "model" | "supplier" | "search">,
) {
  return (
    t.channel === "api" &&
    !t.search &&
    automationModels.some(
      (m) => m.model === t.model && m.supplier === t.supplier,
    )
  );
}
export function supportsRole(
  role: ModelRole,
  model: (typeof automationModels)[number],
) {
  if (role === "research") return model.search;
  if (role === "visual") return model.vision;
  if (isUtility(role))
    return ["openai", "anthropic", "google"].includes(model.supplier);
  return true;
}

export function fallbackAllowed(status: number) {
  return status === 402 || status === 404 || status === 429;
}

export function stageRole(stage: string): ModelRole {
  switch (stage) {
    case "site_profile":
    case "keyword_expansion":
      return "discovery";
    case "research_search":
      return "research";
    case "extract_facts":
      return "extraction";
    case "plan":
      return "planning";
    case "topic_evaluation":
    case "editorial_quality":
    case "editorial_claims":
    case "review_plan":
    case "judge_facts":
      return "judging";
    case "repair_sections":
      return "repair";
    default:
      throw new Error("Unassigned model role");
  }
}
