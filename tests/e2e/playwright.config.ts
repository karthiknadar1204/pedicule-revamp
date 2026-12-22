import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3200";

export default defineConfig({
  use: { baseURL, trace: "retain-on-failure" },
  expect: { timeout: 10_000 },
  webServer: {
    cwd: "../../apps/web",
    command:
      "env -u DATABASE_URL -u DATABASE_URL_UNPOOLED node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3200",
    url: baseURL,
    timeout: 20_000,
  },
});
