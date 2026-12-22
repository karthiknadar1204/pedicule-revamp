import { questionKey } from "@repo/contracts";
import type { RequestSpec } from "./openai";

export type ObjectFields = Record<string, unknown>;

export function object(value: unknown): value is ObjectFields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function records(value: unknown): ObjectFields[] {
  if (!Array.isArray(value) || !value.every(object))
    throw new Error("Invalid response items");
  return value;
}

export function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function safeUrl(text: unknown): text is string {
  if (
    typeof text !== "string" ||
    !/^https?:\/\//i.test(text) ||
    /[\\\s\p{Cc}]/u.test(text)
  )
    return false;
  const url = URL.parse(text);
  return !!url && !url.username && !url.password;
}

export function bodyLinks(text: string) {
  const urls = new Set<string>();
  for (const [match] of text.matchAll(/\bhttps?:\/\/[^\s<>"'\x60\]]+/gi)) {
    let url = match.replace(/[.,!?;:]+$/, "");
    if (url.endsWith(")") && !url.includes("(")) url = url.slice(0, -1);
    if (safeUrl(url)) urls.add(url);
  }
  return [...urls];
}

export function nonblank(text: unknown): text is string {
  return typeof text === "string" && !!text.trim();
}

function phrase(text: string) {
  const normalized = questionKey(text);
  return normalized && " " + normalized + " ";
}

export function matched(text: string, entities: RequestSpec["entities"]) {
  const detected = new Set<string>();
  const normalized = phrase(text);
  for (const { name, aliases, exclusions } of entities) {
    let candidate = normalized;
    for (const phraseToSkip of exclusions.map(phrase)) {
      if (phraseToSkip) candidate = candidate.replaceAll(phraseToSkip, " ");
    }
    if (
      [name, ...aliases]
        .map(phrase)
        .some((value) => value && candidate.includes(value))
    )
      detected.add(name);
  }
  return [...detected];
}
