import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const file = new URL("../apps/api/.env", import.meta.url);
const local = parseEnv(readFileSync(file, "utf8"));
const vault = process.env.PROVIDER_VAULT_KEY ?? local.PROVIDER_VAULT_KEY;
if (!vault)
  throw new Error("Set PROVIDER_VAULT_KEY to use project credentials.");

const { error, status } = spawnSync("bun", ["run", "dev"], {
  stdio: "inherit",
  env: {
    ...process.env,
    PROVIDER_VAULT_KEY: vault,
    CHECK_VAULT_KEY: vault,
  },
});
if (error) throw error;
process.exitCode = status ?? 1;
