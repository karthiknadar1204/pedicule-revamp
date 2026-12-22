import { expect, test } from "bun:test";
import { readWorkerDatabaseConfig } from "@repo/config";
import { spawn } from "node:child_process";
import { once } from "node:events";

const { DATABASE_URL } = readWorkerDatabaseConfig(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(DATABASE_URL).hostname)) {
  throw new Error("Worker tests require local PostgreSQL");
}
const unavailableRedis = "redis://:private-test-value@127.0.0.1:1";

for (const { command, signal } of [
  { command: ["--watch", "src/index.ts"], signal: "SIGINT" },
  { command: ["dist/index.js"], signal: "SIGTERM" },
] as const) {
  test(`worker starts and exits on ${signal} while Redis is unavailable`, async () => {
    const worker = spawn(process.execPath, ["--no-env-file", ...command], {
      env: {
        BUILD_REVISION: "integration",
        WORKER_DATABASE_URL: DATABASE_URL,
        REDIS_URL: unavailableRedis,
      },
    });
    let errors = "";
    worker.stderr.on("data", (chunk) => {
      errors += chunk.toString();
    });
    const options = { signal: AbortSignal.timeout(4000) };
    try {
      const [message] = await once(worker.stdout, "data", options);
      expect(JSON.parse(message.toString())).toEqual({
        service: "worker",
        status: "ready",
        revision: "integration",
      });

      const exit = once(worker, "exit", options);
      worker.kill(signal);
      expect(await exit).toEqual([0, null]);
      expect(errors).not.toContain("private-test-value");
    } finally {
      if (worker.exitCode === null) worker.kill("SIGKILL");
    }
  });
}

test("a missing revision prevents worker startup", () => {
  const result = Bun.spawnSync(
    [process.execPath, "--no-env-file", "dist/index.js"],
    {
      env: {
        WORKER_DATABASE_URL: DATABASE_URL,
        REDIS_URL: unavailableRedis,
      },
    },
  );
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain("BUILD_REVISION");
  expect(result.stderr.toString()).not.toContain("private-test-value");
});
