import { expect, test } from "bun:test";
import { apiHealth, healthPath } from "@repo/contracts";
import { readDatabaseConfig } from "@repo/config";
import { openDatabase } from "@repo/db";
import { createApp } from "../src/app";

test("Bun serves the API over HTTP", async () => {
  const database = openDatabase(readDatabaseConfig(process.env));
  const app = createApp("integration", database);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  try {
    const res = await fetch(new URL(healthPath, server.url));
    expect(res.ok).toBe(true);
    expect(apiHealth.parse(await res.json()).revision).toBe("integration");
  } finally {
    await server.stop(true);
    await database.close();
  }
});

test("a missing build revision stops the production entry before binding", () => {
  const result = Bun.spawnSync([process.execPath, "dist/index.js"], {
    env: { SERVER_SECRET: "private-test-value" },
  });
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain("BUILD_REVISION");
  expect(result.stderr.toString()).not.toContain("private-test-value");
});
