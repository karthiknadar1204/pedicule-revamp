import { judgment, type Judgment } from "@repo/contracts";
import { nonblank, object } from "./answer-evidence";

type Evidence = {
  name: string;
  matched: string;
  excerpt: string;
  recommended: boolean | null;
  infer: boolean;
};

function items(json: string): unknown[] {
  try {
    const value: unknown = JSON.parse(json);
    if (
      object(value) &&
      Object.keys(value).length === 1 &&
      Array.isArray(value.items) &&
      value.items.length <= 8
    )
      return value.items;
  } catch {
    return [];
  }
  return [];
}

export function assessmentEvidence(question: string) {
  const evidence: Evidence[] = [];
  for (const item of items(question)) {
    if (!object(item)) return [];
    const { name, matched, excerpt } = item;
    const recommended =
      item.infer === true && item.recommended === undefined
        ? null
        : item.recommended;
    if (
      !nonblank(name) ||
      !nonblank(matched) ||
      !nonblank(excerpt) ||
      !excerpt.includes(matched) ||
      (typeof recommended !== "boolean" && recommended !== null) ||
      evidence.some((row) => row.name.toLowerCase() === name.toLowerCase())
    )
      return [];
    evidence.push({
      name,
      matched,
      excerpt,
      recommended,
      infer: item.infer === true,
    });
  }
  return evidence;
}

export function parseAssessment(
  text: string,
  question: string,
  model: string,
): Judgment[] {
  const returned = items(text).filter(object);
  return assessmentEvidence(question).map((source) => {
    const { name, matched } = source;
    const unknown: Judgment = {
      name,
      tone: "unknown",
      recommended: null,
      excerpt: null,
      model,
    };
    const matches = returned.filter(
      (row) =>
        typeof row.name === "string" &&
        row.name.toLowerCase() === name.toLowerCase(),
    );
    if (matches.length !== 1) return unknown;
    const result = judgment.safeParse({ ...matches[0], model });
    if (!result.success) return unknown;
    const { excerpt, recommended } = result.data;
    if (
      !nonblank(excerpt) ||
      /\p{Surrogate}/u.test(excerpt) ||
      !source.excerpt.includes(excerpt) ||
      !excerpt.includes(matched) ||
      (recommended !== null && excerpt.trim() === matched.trim())
    )
      return unknown;
    if (
      recommended !== null &&
      recommended !== source.recommended &&
      !(source.infer && source.recommended === null)
    )
      return unknown;
    return { ...result.data, name };
  });
}
