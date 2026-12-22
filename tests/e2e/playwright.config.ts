import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3200";

export default defineConfig({
  use: { baseURL, trace: "retain-on-failure" },
  expect: { timeout: 10_000 },
  webServer: [
    {
      cwd: "../../apps/web",
      command:
        "node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3200",
      url: baseURL,
      timeout: 20_000,
    },
    {
      cwd: "../../apps/worker",
      command: "bun dist/index.js",
      env: { BUILD_REVISION: "e2e-abc123" },
      wait: { stdout: /"status"\s*:\s*"ready"/ },
      timeout: 10_000,
    },
  ],
});
