import { spawn, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const file = new URL("../apps/api/.env", import.meta.url);
const local = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
const env = {
  ...process.env,
  BUILD_REVISION: execFileSync("git", ["rev-parse", "--short=12", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  INNGEST_DEV: "1",
  INNGEST_BASE_URL: "http://127.0.0.1:8288",
};
const config = { ...local, ...env };
const children = new Set();
function shutdown(code) {
  if (process.exitCode !== undefined) return;
  process.exitCode = code;
  for (const child of children) child.kill("SIGTERM");
}
function start(command, args, options) {
  const child = spawn(command, args, { stdio: "inherit", ...options });
  children.add(child);
  child.once("error", (error) => {
    console.error(error.message);
    shutdown(1);
  });
  child.once("exit", (code) => {
    children.delete(child);
    shutdown(code ?? 1);
  });
}
process.once("SIGINT", () => shutdown(0));
process.once("SIGTERM", () => shutdown(0));

const ports = [env.INNGEST_WORKER_PORT ?? 8292];
if (
  config.GITHUB_APP_ID &&
  config.GITHUB_APP_PRIVATE_KEY_BASE64 &&
  config.PROVIDER_VAULT_KEY
) {
  ports.push(config.INNGEST_PUBLISHER_PORT ?? 8291);
  start("bun", ["src/publication/server.ts"], { cwd: "apps/api", env });
}
const { PATH, HOME, TMPDIR } = process.env;
start(
  "inngest",
  [
    "dev",
    "--host",
    "127.0.0.1",
    "--persist",
    "--no-discovery",
    ...ports.flatMap((port) => [
      "-u",
      "http://127.0.0.1:" + port + "/api/inngest",
    ]),
  ],
  { env: { PATH, HOME, TMPDIR } },
);
start(
  "turbo",
  ["run", "dev", "--filter=web", "--filter=api", "--filter=worker"],
  { env },
);
