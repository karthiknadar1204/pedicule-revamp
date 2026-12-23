import { test, expect } from "bun:test";
import {
  validWebhook,
  appCredentials,
  githubConfig,
  GithubError,
} from "./index";
import { failure, readJson } from "./http";

test("only missing installations confirm lost repository access", () => {
  for (const status of [404, 410]) {
    expect(failure("installation", status).code).toBe("GITHUB_ACCESS");
    expect(failure("resource", status).code).toBe("GITHUB_UNAVAILABLE");
  }
  for (const status of [401, 403, 408, 422, 429, 500, 503, 504]) {
    expect(failure("installation", status).code).toBe("GITHUB_UNAVAILABLE");
    expect(failure("resource", status).code).toBe("GITHUB_UNAVAILABLE");
  }
});

test("an interrupted request and an unreadable body preserve the grant", async () => {
  const url = "data:application/json,%7B%7D";
  expect(await readJson("resource", fetch(url))).toEqual({});
  const signal = AbortSignal.abort(
    new DOMException("Timed out", "TimeoutError"),
  );
  const interrupted = readJson(
    "resource",
    fetch("http://localhost/", { signal }),
  );
  await expect(interrupted).rejects.toBeInstanceOf(GithubError);
  await expect(interrupted).rejects.toMatchObject({
    code: "GITHUB_UNAVAILABLE",
  });
  await expect(
    readJson("installation", fetch("data:application/json,%7B")),
  ).rejects.toMatchObject({ code: "GITHUB_UNAVAILABLE" });
});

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
