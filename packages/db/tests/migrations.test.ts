import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { readMigrationFiles } from "drizzle-orm/migrator";
import journal from "../migrations/meta/_journal.json";
import { connect } from "../src/connection";
import { runMigrations } from "../src/migrate";
import { runtimeUrl } from "../src/provision";

const migrationsFolder = join(import.meta.dir, "../migrations");

function branch(env: Record<string, string | undefined>) {
  const { DATABASE_URL_UNPOOLED: url } = readMigrationConfig(env);
  const { DATABASE_URL } = readDatabaseConfig(env);
  const runtimeTarget = new URL(DATABASE_URL);
  if (
    runtimeUrl(url, runtimeTarget.password, "pedicule_runtime") !==
    runtimeTarget.href
  ) {
    throw new Error("Runtime and owner must connect to the same database");
  }
  const owner = connect(url, 1);
  const runtime = connect(DATABASE_URL, 1);
  return { url, owner, runtime };
}

async function migratePrevious(url: string) {
  const folder = mkdtempSync(join(tmpdir(), "pedicule-previous-"));
  try {
    const entries = journal.entries.slice(0, -1);
    cpSync(migrationsFolder, folder, { recursive: true });
    writeFileSync(
      join(folder, "meta/_journal.json"),
      JSON.stringify({ ...journal, entries }),
    );
    await runMigrations(url, folder);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

async function history(owner: ReturnType<typeof connect>) {
  const migrations = await owner<
    { hash: string }[]
  >`select hash from drizzle.__drizzle_migrations order by created_at`;
  return migrations.map((row) => row.hash);
}

async function assertRollback(runtime: ReturnType<typeof connect>) {
  const db = drizzle({ client: runtime });
  const insert = sql`insert into api_builds (revision) values ('rollback-check')`;
  await expect(
    db.transaction(async (tx) => {
      await tx.execute(insert);
      await tx.execute(insert);
    }),
  ).rejects.toMatchObject({ cause: { errno: "23505" } });
  expect(
    await runtime`select revision from api_builds where revision = 'rollback-check'`,
  ).toHaveLength(0);
}

test("fresh, repeated and seeded upgrades converge with isolated, restricted runtimes", async () => {
  const fresh = branch(process.env);
  const upgrade = branch({
    DATABASE_URL_UNPOOLED: process.env.UPGRADE_DATABASE_URL_UNPOOLED,
    DATABASE_URL: process.env.UPGRADE_DATABASE_URL,
  });
  const branches = [fresh, upgrade];
  try {
    for (const { owner } of branches) {
      expect(
        await owner`select tablename from pg_tables where schemaname in ('public', 'drizzle')`,
      ).toHaveLength(0);
    }
    const expected = readMigrationFiles({ migrationsFolder }).map(
      ({ hash }) => hash,
    );
    expect(expected.length).toBeGreaterThan(1);
    await runMigrations(fresh.url);
    expect(await history(fresh.owner)).toEqual(expected);
    await migratePrevious(upgrade.url);
    expect(await history(upgrade.owner)).toEqual(expected.slice(0, -1));
    const [seed] = await upgrade.owner`
      insert into api_builds (revision) values ('previous-release') returning registered_at
    `;
    for (const { url, owner, runtime } of branches) {
      await runMigrations(url);
      expect(await history(owner)).toEqual(expected);
      await expect(
        runtime.begin(async (tx) => {
          await tx`create table public.denied (id integer)`;
          throw new Error("Runtime created a table");
        }),
      ).rejects.toMatchObject({ errno: "42501" });
    }
    const readSeed = (runtime: typeof fresh.runtime) => runtime`
      select registered_at, observed_at from api_builds where revision = 'previous-release'
    `;
    expect(await readSeed(fresh.runtime)).toHaveLength(0);
    const [saved] = await readSeed(upgrade.runtime);
    expect(saved).toEqual({
      registered_at: seed.registered_at,
      observed_at: null,
    });
    await assertRollback(fresh.runtime);
  } finally {
    await Promise.all(
      branches.flatMap(({ owner, runtime }) => [
        owner.close(),
        runtime.close(),
      ]),
    );
  }
}, 90_000);
