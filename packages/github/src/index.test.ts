import { test, expect } from "bun:test";
import { validWebhook, appCredentials, githubConfig } from "./index";

test("GitHub webhook verification binds the signature to the exact body", () => {
  const body = new TextEncoder().encode("Hello, World!");
  const secret = "It's a Secret to Everybody";
  const signature =
    "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";
  expect(validWebhook(secret, body, signature)).toBe(true);
  expect(validWebhook(secret, body.slice(1), signature)).toBe(false);
  expect(validWebhook(secret, body, undefined)).toBe(false);
  expect(validWebhook(secret, body, "sha256=")).toBe(false);
  expect(appCredentials({})).toBeNull();
  expect(githubConfig({})).toBeNull();
});
