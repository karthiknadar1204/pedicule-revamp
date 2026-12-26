import { extractMentions } from "@repo/contracts";
import type { RequestSpec } from "./openai";
export { bodyLinks } from "@repo/contracts";

export {
  object,
  records,
  count,
  safeUrl,
  nonblank,
  type ObjectFields,
} from "@repo/contracts";

export function matched(text: string, entities: RequestSpec["entities"]) {
  return [
    ...new Set(
      extractMentions(text, entities)
        .filter((hit) => !hit.review && hit.kind !== "domain")
        .map((hit) => hit.name),
    ),
  ];
}
