import { z } from "zod/mini";
import { automationModels, type ModelRoute } from "./model-routing";
import type { ProviderTarget } from "./providers";
import { resourceId } from "./workspaces";

export const roleLabels = {
  onboarding: "Website profile and question suggestions",
  assessment: "Sentiment and recommendations",
} as const;
export type ModelRole = keyof typeof roleLabels;
export const modelRoles = Object.keys(roleLabels) as ModelRole[];
const selection = z.strictObject({
  connectionId: resourceId,
  model: z.string().check(z.minLength(1), z.maxLength(160)),
});
const choice = z.strictObject({
  primary: selection,
});
export const modelSelections = z.partialRecord(z.enum(modelRoles), choice);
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
