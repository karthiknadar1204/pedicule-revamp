import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { env } from "node:process";
import { URL } from "node:url";
import { expect, test } from "@playwright/test";

async function startApi(revision: string) {
  const port = 4000;
  const probe = createServer().listen(port, "127.0.0.1");
  await once(probe, "listening");
  await once(probe.close(), "close");

  const api = spawn("bun", ["dist/index.js"], {
    cwd: new URL("../../apps/api/", import.meta.url),
    env: { ...env, API_PORT: String(port), BUILD_REVISION: revision },
    stdio: "inherit",
  });
  return async () => {
    if (api.kill("SIGKILL")) await once(api, "exit");
  };
}

async function verifyWorker(revision: string) {
  const worker = spawn("bun", ["dist/index.js"], {
    cwd: new URL("../../apps/worker/", import.meta.url),
    env: { ...env, BUILD_REVISION: revision },
  });
  let output = "";
  worker.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  try {
    await expect.poll(() => output).toContain('"event":"build_observed"');
    const line = output
      .split("\n")
      .find((line) => line.includes('"event":"build_observed"'));
    expect(JSON.parse(line!)).toMatchObject({
      revision,
      registeredAt: expect.any(String),
      observedAt: expect.any(String),
    });
  } finally {
    if (worker.kill("SIGTERM")) await once(worker, "exit");
  }
}

test("the home page recovers when the API restarts", async ({ page }) => {
  test.setTimeout(45_000);
  const status = page.getByTestId("api-status");
  const revision = page.getByTestId("api-revision");
  const build = "e2e-" + randomUUID();
  let stopApi = await startApi(build);

  try {
    const [response, ready] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/health/live" &&
          response.ok(),
      ),
      page.waitForResponse("**/api/health/ready"),
      page.goto("/"),
    ]);
    expect(new URL(response.url()).origin).toBe(new URL(page.url()).origin);
    expect(response.headers()["x-request-id"]).toBeTruthy();
    expect(await response.json()).toEqual({
      service: "api",
      status: "ok",
      revision: build,
    });
    await expect(status).toContainText("Operational");
    await expect(revision).toHaveText(build);
    expect(new URL(ready.url()).origin).toBe(new URL(page.url()).origin);
    const databaseStatus = page.getByTestId("database-status");
    await expect(databaseStatus).toHaveText(/^Ready at /);
    expect(ready.status()).toBe(200);
    expect(ready.headers()["cache-control"]).toBe("no-store");
    expect(ready.headers()["x-request-id"]).toBeTruthy();
    expect(await ready.json()).toEqual({ service: "api", status: "ready" });
    await verifyWorker(build);
    const [refreshed] = await Promise.all([
      page.waitForResponse("**/api/health/ready"),
      page.getByRole("button", { name: "Refresh" }).click(),
    ]);
    expect(refreshed.status()).toBe(200);
    expect(refreshed.headers()["x-request-id"]).not.toBe(
      ready.headers()["x-request-id"],
    );

    await stopApi();
    await expect(status).toContainText("Unavailable");

    stopApi = await startApi("e2e-def456");
    await expect(status).toContainText("Operational");
    await expect(revision).toHaveText("e2e-def456");
    await expect(databaseStatus).toHaveText(/^Ready at /);
  } finally {
    await stopApi();
  }
});
