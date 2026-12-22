import { expect, test } from "bun:test";
import { collectionEligible } from "./index";

test("only supported collection routes accept nonempty questions within their limits", () => {
  for (const [id, limit] of [
    ["app", 2000],
    ["gemini-app", 2000],
    ["google-mode", 700],
    ["google-overview", 700],
  ] as const) {
    expect(collectionEligible(id, " ")).toBe(false);
    expect(collectionEligible(id, "a".repeat(limit))).toBe(true);
    expect(collectionEligible(id, "a".repeat(limit + 1))).toBe(false);
  }
  expect(collectionEligible("gemini-api", "Which tools work offline?")).toBe(
    false,
  );
});

test("Google Overview quotes exclude search operators with a higher supplier fee", () => {
  for (const operator of [
    "allinanchor",
    "allintext",
    "allintitle",
    "allinurl",
    "cache",
    "define",
    "definition",
    "filetype",
    "id",
    "inanchor",
    "info",
    "intext",
    "intitle",
    "inurl",
    "link",
    "site",
  ]) {
    expect(
      collectionEligible("google-overview", "Find " + operator + ":example"),
    ).toBe(false);
  }
  expect(collectionEligible("google-overview", "SITE ：example.org")).toBe(
    false,
  );
  expect(collectionEligible("app", "What does site:example.org mean?")).toBe(
    true,
  );
});
