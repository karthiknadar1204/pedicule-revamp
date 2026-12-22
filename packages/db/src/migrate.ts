import { join } from "node:path";
import { readMigrationConfig } from "@repo/config";
import { drizzle } from "drizzle-orm/bun-sql";
import { migrate } from "drizzle-orm/bun-sql/migrator";
import { connect } from "./connection";

export async function runMigrations(url: string, folder?: string) {
  const connection = connect(url, 1);
  const started = performance.now();
  try {
    await connection`SET statement_timeout = '60s'`;
    await connection`SET lock_timeout = '10s'`;
    await connection`SELECT pg_advisory_lock(hashtext('pedicule_migrations'))`;
    await migrate(drizzle({ client: connection }), {
      migrationsFolder: folder ?? join(import.meta.dir, "../migrations"),
    });
    const [latest] =
      await connection`SELECT count(*)::int AS version FROM drizzle.__drizzle_migrations`;
    console.log(
      JSON.stringify({
        event: "database_migrated",
        version: latest.version,
        durationMs: Math.round(performance.now() - started),
      }),
    );
  } finally {
    await connection.close();
  }
}

if (import.meta.main) {
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  try {
    await runMigrations(DATABASE_URL_UNPOOLED);
  } catch {
    console.error(JSON.stringify({ event: "database_migration_failed" }));
    process.exitCode = 1;
  }
}
