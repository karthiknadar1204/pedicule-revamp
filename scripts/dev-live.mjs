import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const file = new URL("../apps/api/.env", import.meta.url);
const local = parseEnv(readFileSync(file, "utf8"));
const key = local.OPENAI_API_KEY;
if (!key || !/^[!-~]{16,512}$/.test(key)) {
  throw new Error(
    "Set OPENAI_API_KEY in apps/api/.env before running dev:live.",
  );
}

const credentials = {
  openai: key,
  anthropic: local.ANTHROPIC_API_KEY,
  google: local.GEMINI_API_KEY,
  perplexity: local.PERPLEXITY_API_KEY,
  dataforseo:
    local.DATAFORSEO_LOGIN && local.DATAFORSEO_PASSWORD
      ? local.DATAFORSEO_LOGIN + ":" + local.DATAFORSEO_PASSWORD
      : undefined,
};
const { error, status } = spawnSync("bun", ["run", "dev"], {
  stdio: "inherit",
  env: {
    ...process.env,
    OPENAI_API_KEY: undefined,
    CHECK_OPENAI_KEY: key,
    CHECK_ANTHROPIC_KEY: credentials.anthropic || undefined,
    CHECK_GEMINI_KEY: credentials.google || undefined,
    CHECK_PERPLEXITY_KEY: credentials.perplexity || undefined,
    CHECK_DATAFORSEO_KEY: credentials.dataforseo,
    CHECK_PLATFORM_SUPPLIERS: Object.keys(credentials)
      .filter((name) => credentials[name])
      .join(","),
    CHECK_PLATFORM_ENABLED: "1",
  },
});
if (error) throw error;
process.exitCode = status ?? 1;
