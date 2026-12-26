import { defineConfig } from "@playwright/test";
import { baseURL } from "./api.js";

export default defineConfig({
  workers: 1,
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH },
    trace: "retain-on-failure",
  },
  expect: { timeout: 10_000 },
  webServer: {
    cwd: "../../apps/web",
    command:
      "env -u OPENAI_API_KEY -u CHECK_VAULT_KEY -u PROVIDER_VAULT_KEY -u REDIS_URL -u DATABASE_URL -u WORKER_DATABASE_URL -u DATABASE_URL_UNPOOLED node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3200",
    url: baseURL,
    timeout: 20_000,
  },
});
