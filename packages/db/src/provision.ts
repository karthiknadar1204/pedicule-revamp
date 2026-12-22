import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { connect } from "./connection";

export function runtimeUrl(ownerUrl: string, password: string) {
  const url = new URL(ownerUrl);
  url.username = "pedicule_runtime";
  url.password = password;
  if (url.hostname.endsWith(".neon.tech")) {
    url.hostname = url.hostname.replace(".", "-pooler.");
  }
  return readDatabaseConfig({ DATABASE_URL: url.href }).DATABASE_URL;
}

export async function provisionRuntime(ownerUrl: string, password: string) {
  const connection = connect(ownerUrl, 1);
  try {
    await connection.begin(async (tx) => {
      await tx`select set_config('pedicule.runtime_password', ${password}, true)`;
      await tx`DO $role$
        BEGIN
          EXECUTE format('CREATE ROLE pedicule_runtime LOGIN NOINHERIT NOCREATEDB NOCREATEROLE PASSWORD %L',
            current_setting('pedicule.runtime_password'));
        END
      $role$`;
      await tx`ALTER ROLE pedicule_runtime SET statement_timeout = '3s'`;
      await tx`ALTER ROLE pedicule_runtime SET lock_timeout = '2s'`;
      await tx`ALTER ROLE pedicule_runtime SET idle_in_transaction_session_timeout = '5s'`;
    });
  } finally {
    await connection.close();
  }
}

if (import.meta.main) {
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  const file = process.argv[2];
  if (!file) throw new Error("Supply a new runtime environment file path");
  const password = randomBytes(32).toString("hex");
  const url = runtimeUrl(DATABASE_URL_UNPOOLED, password);
  writeFileSync(file, `DATABASE_URL=${url}\n`, { flag: "wx", mode: 0o600 });
  try {
    await provisionRuntime(DATABASE_URL_UNPOOLED, password);
  } catch {
    throw new Error(
      "Runtime role provisioning failed. Check owner access and existing roles.",
    );
  }
}
