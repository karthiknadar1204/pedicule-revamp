import { expect, test } from "bun:test";
import { apiHealth, healthPath } from "@repo/contracts";
import { createLiveApp } from "../src/app";

const app = createLiveApp("test-revision");

test("health returns the running revision and distinct request IDs", async () => {
  const first = await app.request(healthPath);
  const second = await app.request(healthPath);
  expect(first.status).toBe(200);
  expect(first.headers.get("Cache-Control")).toBe("no-store");
  expect(first.headers.get("X-Request-ID")).toBeTruthy();
  expect(first.headers.get("X-Request-ID")).not.toBe(
    second.headers.get("X-Request-ID"),
  );
  expect(apiHealth.parse(await first.json()).revision).toBe("test-revision");
});

test("missing routes retain the caller's trace ID", async () => {
  const response = await app.request("/missing", {
    headers: { "x-request-id": "check-1" },
  });
  expect(response.status).toBe(404);
  expect(response.headers.get("X-Request-ID")).toBe("check-1");
  expect(await response.json()).toEqual({ code: "NOT_FOUND" });
});
