import { test, expect } from "bun:test";
import { domainInput, normalizeWebsite, profileInput } from "./sites";

test("public website URLs have one hostname and a stable URL without credentials or tracking", () => {
  expect(
    normalizeWebsite("  ExAmple.Org./start?token=ignored#ref ")?.href,
  ).toBe("https://example.org/start");
  expect(normalizeWebsite("https://bücher.example:443")?.hostname).toBe(
    "xn--bcher-kva.example",
  );
  for (const url of [
    "localhost",
    "http://127.1",
    "https://[::1]",
    "https://a:b@example.com",
    "ftp://example.org",
    "https://example.org:8080",
    "//example.org",
    "https://foo..example",
    "https://a\\b.com",
  ]) {
    expect(domainInput.safeParse({ url }).success).toBe(false);
  }
});

test("incomplete drafts are allowed, review requires valid locale and timezone and distinct products", () => {
  const data = {
    company: "Example",
    market: "India",
    language: "en-IN",
    timeZone: "Asia/Kolkata",
    description: "",
    exclusions: [],
    subdomains: [],
    products: ["One", "Two"],
    reviewed: true,
  };
  expect(profileInput.safeParse(data).success).toBe(true);
  for (const override of [
    { language: "bad code" },
    { market: "" },
    { timeZone: "No/Zone" },
    { company: "" },
    { products: ["One", "one"] },
  ]) {
    expect(profileInput.safeParse({ ...data, ...override }).success).toBe(
      false,
    );
  }
  expect(
    profileInput.safeParse({
      ...data,
      company: "",
      timeZone: "",
      reviewed: false,
    }).success,
  ).toBe(true);
});
