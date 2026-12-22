import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";

for (const { command, signal } of [
  { command: ["--watch", "src/index.ts"], signal: "SIGINT" },
  { command: ["dist/index.js"], signal: "SIGTERM" },
] as const) {
  test(`worker starts and exits on ${signal}`, async () => {
    const worker = spawn(process.execPath, ["--no-env-file", ...command], {
      env: {
        BUILD_REVISION: "integration",
        WORKER_DATABASE_URL: process.env.WORKER_DATABASE_URL,
      },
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
        WORKER_DATABASE_URL: process.env.WORKER_DATABASE_URL,
        SERVER_SECRET: "private-test-value",
      },
    },
  );
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain("BUILD_REVISION");
  expect(result.stderr.toString()).not.toContain("private-test-value");
});
