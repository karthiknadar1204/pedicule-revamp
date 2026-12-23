import { expect, test } from "bun:test";
import { googleMatch, googleStart, type GoogleProperty } from "./google";

test("Google suggestions respect domain boundaries, URL prefixes and web stream origins", () => {
  const search: GoogleProperty = {
    service: "search",
    id: "sc-domain:example.org",
    siteUrl: null,
    streamId: null,
    name: "Example",
    timeZone: "America/Los_Angeles",
  };
  expect(googleMatch("https://docs.example.org", search)).toBe(true);
  expect(googleMatch("https://notexample.org", search)).toBe(false);
  expect(googleMatch(null, search)).toBe(false);
  const prefix = { ...search, id: "https://example.org/shop/" };
  expect(googleMatch("https://example.org/shop/item", prefix)).toBe(true);
  expect(googleMatch("http://example.org/shop/item", prefix)).toBe(false);
  expect(googleMatch("https://example.org/", prefix)).toBe(false);
  const analytics: GoogleProperty = {
    ...search,
    service: "analytics",
    id: "1024",
    streamId: "456",
    siteUrl: "https://example.org",
  };
  expect(googleMatch("https://example.org/shop/", analytics)).toBe(true);
  expect(googleMatch("https://docs.example.org", analytics)).toBe(false);
});

test("Google consent requires an explicit distinct selection in one project", () => {
  const scope = {
    workspaceId: crypto.randomUUID(),
    projectId: crypto.randomUUID(),
  };
  for (const services of [[], ["search", "search"], ["admin"]])
    expect(googleStart.safeParse({ ...scope, services }).success).toBe(false);
  expect(
    googleStart.safeParse({ ...scope, services: ["analytics", "search"] })
      .success,
  ).toBe(true);
});
