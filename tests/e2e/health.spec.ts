import { spawn } from "node:child_process";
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

test("the home page recovers when the API restarts", async ({ page }) => {
  const status = page.getByTestId("api-status");
  const revision = page.getByTestId("api-revision");
  let stopApi = await startApi("e2e-abc123");

  try {
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/health/live" &&
          response.ok(),
      ),
      page.goto("/"),
    ]);
    expect(new URL(response.url()).origin).toBe(new URL(page.url()).origin);
    expect(response.headers()["x-request-id"]).toBeTruthy();
    expect(await response.json()).toEqual({
      service: "api",
      status: "ok",
      revision: "e2e-abc123",
    });
    await expect(status).toContainText("Operational");
    await expect(revision).toHaveText("e2e-abc123");

    await stopApi();
    await expect(status).toContainText("Unavailable");

    stopApi = await startApi("e2e-def456");
    await expect(status).toContainText("Operational");
    await expect(revision).toHaveText("e2e-def456");
  } finally {
    await stopApi();
  }
});
