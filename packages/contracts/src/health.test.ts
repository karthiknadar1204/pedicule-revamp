import { expect, test } from "bun:test";
import { apiHealth } from "./index";

test("health requires an API revision and a known state", () => {
  const response = {
    service: "api",
    status: "ok",
    revision: "abc123",
  } as const;
  expect(apiHealth.parse(response)).toEqual(response);
  for (const change of [
    { revision: "" },
    { service: "worker" },
    { status: "error" },
  ]) {
    expect(apiHealth.safeParse({ ...response, ...change }).success).toBe(false);
  }
});
