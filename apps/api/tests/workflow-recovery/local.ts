import { SQL } from "bun";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { modelCost } from "@repo/contracts";
import type { WorkflowProvider } from "@repo/db";
import { until } from "./engine";

export function localDatabase() {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  const owner = new URL(DATABASE_URL_UNPOOLED);
  const runtime = new URL(config.DATABASE_URL);
  if (
    !["127.0.0.1", "localhost"].includes(owner.hostname) ||
    owner.host !== runtime.host ||
    owner.pathname !== runtime.pathname
  )
    throw new Error(
      "Workflow recovery requires the same isolated local PostgreSQL database",
    );
  return {
    config,
    sql: new SQL(DATABASE_URL_UNPOOLED, {
      max: 1,
      prepare: false,
      tls: { rejectUnauthorized: false },
    }),
  };
}

export function ledger(sql: SQL, name: string) {
  const table = sql(name);
  async function create() {
    await sql`create table ${table} (
      operation uuid primary key, proof text not null, response text unique,
      probed_at timestamptz not null default clock_timestamp(),
      probes int not null default 0, submissions int not null default 0,
      recoveries int not null default 0, cost int
    )`;
    await sql`create function ${table}() returns trigger language plpgsql as $$
    begin
      if tg_name = old.stage || '_' || old.id::text then
        perform pg_advisory_xact_lock(hashtext(tg_name),0);
        raise exception 'Interrupted worker transaction';
      end if;
      return new;
    end
    $$`;
  }
  async function interrupt(
    phase: string,
    id: string,
    run: () => Promise<void>,
    kill: () => Promise<void>,
  ) {
    if (phase === "accepted") {
      await run();
      await until(
        "provider acceptance",
        async () => (await read(id))?.response != null,
      );
      await kill();
      return;
    }
    const key = phase + "_" + id;
    const trigger = sql(key);
    await sql`create trigger ${trigger} before update on workflow_operations
      for each row when ((old.submitted_at is null and new.submitted_at is not null)
         or new.status='completed') execute function ${table}()`;
    try {
      await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${key}),0)`;
        await run();
        await until("worker transition at " + phase, async () => {
          const [row] = await tx`select exists(
            select 1 from pg_locks where locktype='advisory' and not granted and pg_backend_pid()=any(pg_blocking_pids(pid))
          ) as blocked`;
          return row.blocked;
        });
        await kill();
      });
    } finally {
      await sql`drop trigger ${trigger} on workflow_operations`;
    }
  }
  async function read(id: string) {
    const [row] = await sql`select * from ${table} where operation=${id}`;
    return row;
  }
  const usage = {
    inputTokens: 8,
    outputTokens: 2,
    cachedTokens: 0,
    searchCalls: 0,
  };
  function provider(stopAfterAcceptance?: string): WorkflowProvider {
    return {
      async probe({ operationId, proof }) {
        await sql`insert into ${table} as t (operation, proof, probes)
          values (${operationId}, ${proof}, 1)
          on conflict(operation) do update set probes=t.probes+1`;
        return "ready";
      },
      async submit(call) {
        const cost = modelCost(call, { ...usage, searches: 0 }, false);
        const [row] = await sql`update ${table}
          set response=coalesce(response, ${"resp_" + randomUUID()}),
              submissions=submissions+1,cost=${cost}
          where operation=${call.operationId} and proof=${call.proof}
          returning response,cost`;
        if (!row) throw new Error("Submission was not authorized by the probe");
        if (call.operationId === stopAfterAcceptance)
          await new Promise<never>(() => {});
        return {
          status: "accepted",
          responseId: row.response,
          valid: true,
          usage: { ...usage, costMicros: row.cost },
        };
      },
      async recover(call, responseId) {
        const [row] = await sql`update ${table} set recoveries=recoveries+1
          where operation=${call.operationId} and proof=${call.proof} and response=${responseId}
          returning cost`;
        if (!row) return { status: "uncertain" };
        return {
          status: "accepted",
          responseId,
          valid: true,
          usage: { ...usage, costMicros: row.cost },
        };
      },
    };
  }
  return {
    create,
    read,
    provider,
    interrupt,
    async drop() {
      await sql`drop function if exists ${table}() cascade`;
      await sql`drop table if exists ${table}`;
    },
  };
}
