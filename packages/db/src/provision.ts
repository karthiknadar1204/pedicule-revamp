import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import {
  readDatabaseConfig,
  readWorkerDatabaseConfig,
  readMigrationConfig,
} from "@repo/config";
import { connect } from "./connection";

type Role = "pedicule_runtime" | "pedicule_worker";

export function runtimeUrl(ownerUrl: string, password: string, role: Role) {
  const url = new URL(ownerUrl);
  url.username = role;
  url.password = password;
  if (url.hostname.endsWith(".neon.tech")) {
    url.hostname = url.hostname.replace(".", "-pooler.");
  }
  if (role === "pedicule_worker")
    return readWorkerDatabaseConfig({ WORKER_DATABASE_URL: url.href })
      .DATABASE_URL;
  return readDatabaseConfig({ DATABASE_URL: url.href }).DATABASE_URL;
}

async function provisionRuntime(
  ownerUrl: string,
  password: string,
  role: Role,
) {
  const connection = connect(ownerUrl, 1);
  try {
    await connection.begin(async (tx) => {
      await tx`select set_config('pedicule.runtime_password', ${password}, true),
        set_config('pedicule.runtime_role', ${role}, true)`;
      await tx`DO $role$
        DECLARE
          runtime_name text := current_setting('pedicule.runtime_role');
        BEGIN
          EXECUTE format('CREATE ROLE %I LOGIN NOINHERIT NOCREATEDB NOCREATEROLE PASSWORD %L',
            runtime_name, current_setting('pedicule.runtime_password'));
          EXECUTE format('ALTER ROLE %I SET statement_timeout = %L', runtime_name, '3s');
          EXECUTE format('ALTER ROLE %I SET lock_timeout = %L', runtime_name, '2s');
          EXECUTE format('ALTER ROLE %I SET idle_in_transaction_session_timeout = %L', runtime_name, '5s');
        END
      $role$`;
    });
  } finally {
    await connection.close();
  }
}

if (import.meta.main) {
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  const [, , file, target = "api"] = process.argv;
  if (!file || !["api", "worker"].includes(target))
    throw new Error(
      "Supply a new runtime environment file path and api or worker",
    );
  const role = target === "worker" ? "pedicule_worker" : "pedicule_runtime";
  const key = target === "worker" ? "WORKER_DATABASE_URL" : "DATABASE_URL";
  const password = randomBytes(32).toString("hex");
  const url = runtimeUrl(DATABASE_URL_UNPOOLED, password, role);
  writeFileSync(file, `${key}=${url}\n`, { flag: "wx", mode: 0o600 });
  try {
    await provisionRuntime(DATABASE_URL_UNPOOLED, password, role);
  } catch {
    throw new Error(
      "Runtime role provisioning failed. Check owner access and existing roles.",
    );
  }
}
