import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const file = new URL("../apps/api/.env", import.meta.url);
const key = parseEnv(readFileSync(file, "utf8")).OPENAI_API_KEY;
if (!key || !/^[!-~]{16,512}$/.test(key)) {
  throw new Error(
    "Set OPENAI_API_KEY in apps/api/.env before running dev:live.",
  );
}

const { error, status } = spawnSync("bun", ["run", "dev"], {
  stdio: "inherit",
  env: {
    ...process.env,
    OPENAI_API_KEY: undefined,
    CHECK_OPENAI_KEY: key,
    CHECK_PLATFORM_ENABLED: "1",
  },
});
if (error) throw error;
process.exitCode = status ?? 1;
