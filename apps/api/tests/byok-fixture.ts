import { randomBytes } from "node:crypto";
import { readDatabaseConfig } from "@repo/config";
import {
  currentUser,
  resourceId,
  supplier,
  type Supplier,
  type CurrentUser,
} from "@repo/contracts";
import { openDatabase, spendingService, type Database } from "@repo/db";

export async function projectCredential(
  database: Database,
  actor: CurrentUser,
  workspace: string,
  project: string,
  vault: string,
  liveKey: string | undefined,
  provider: Supplier,
) {
  const config = readDatabaseConfig(process.env);
  if (
    !["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname)
  )
    throw new Error("Provider fixtures require local PostgreSQL");
  const service = spendingService(database, actor, workspace, project, vault);
  const row = await service.credentials.add({
    supplier: provider,
    key:
      liveKey ??
      (provider === "dataforseo" ? "tester@example.org:" : "") +
        randomBytes(32).toString("base64url"),
  });
  if (liveKey) {
    await service.credentials.verify(row.id, { version: row.version });
    return row.id;
  }
  const models = (await service.targets())
    .filter((target) => target.supplier === provider)
    .map((target) => target.model);
  const client = await database.db.$client.connect();
  try {
    await client.query("begin");
    await client.query(
      "select set_config('pedicule.actor',$1,true),set_config('pedicule.workspace',$2,true),set_config('pedicule.project',$3,true)",
      [actor.id, workspace, project],
    );
    const result = await client.query(
      "update provider_connections set status='verified', verified_models=$1::jsonb where id=$2 and owner_id=$3",
      [JSON.stringify([...new Set(models)]), row.id, actor.id],
    );
    if (result.rowCount !== 1) throw new Error("Missing test credential");
    await client.query("commit");
    return row.id;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

if (import.meta.main) {
  const config = readDatabaseConfig(process.env);
  const vault = process.env.PROVIDER_VAULT_KEY;
  if (!vault) throw new Error("Fixture vault missing");
  const database = openDatabase(config);
  try {
    const input = JSON.parse(await Bun.stdin.text());
    const id = await projectCredential(
      database,
      currentUser.parse(input.user),
      resourceId.parse(input.workspace),
      resourceId.parse(input.project),
      vault,
      input.liveKey,
      supplier.parse(input.provider),
    );
    await Bun.write(Bun.stdout, id);
  } finally {
    await database.close();
  }
}
