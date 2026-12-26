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

async function migrateThrough(url: string, count: number) {
  const folder = mkdtempSync(join(tmpdir(), "pedicule-previous-"));
  try {
    const entries = journal.entries.slice(0, count);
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

async function seedStage24(owner: ReturnType<typeof connect>) {
  await owner.begin(async (tx) => {
    await tx`insert into "user" (id,name,email,created_at,updated_at)
      values ('owner','Owner','owner@example.test',now(),now())`;
    const [workspace] = await tx`insert into workspaces (name,owner_id)
      values ('Agency','owner') returning id`;
    const [project] = await tx`insert into projects (workspace_id,name)
      values (${workspace.id},'Shop') returning id`;
    const w = workspace.id;
    const p = project.id;
    await tx`insert into site_profiles (workspace_id,project_id,hostname,url)
      values (${w},${p},'example.test','https://example.test')`;
    await tx`insert into prompt_sets (workspace_id,project_id,actor_id,actor_name,version,context)
      values (${w},${p},'owner','Owner',1,'{}')`;
    await tx`insert into spend_quotes (workspace_id,project_id,set_id,creator_id,data,expires_at)
      select workspace_id,project_id,id,actor_id,jsonb_build_object('plan',jsonb_build_object('funding',f)),now()+interval '1 hour'
      from prompt_sets cross join unnest(array['trial','managed']) f`;
    await tx`insert into spend_holds (workspace_id,project_id,quote_id,owner_id,request_key,fingerprint,period,funding,status,amount_micros,units,expires_at)
      select workspace_id,project_id,id,creator_id,gen_random_uuid(),'before','2026-01',data#>>'{plan,funding}',
        case when data#>>'{plan,funding}'='trial' then 'settled' else 'reserved' end,150,1,expires_at
      from spend_quotes`;
    await tx`insert into provider_work (workspace_id,project_id,hold_id,target_id,market,quantity,attempt_micros)
      select workspace_id,project_id,id,'nano','India',1,150 from spend_holds`;
    await tx`insert into provider_outbox (workspace_id,project_id,work_id)
      select w.workspace_id,w.project_id,w.id from provider_work w join spend_holds h on h.id=w.hold_id where h.status='reserved'`;
    await tx`insert into billable_attempts (workspace_id,project_id,hold_id,work_id,slot,attempt)
      select workspace_id,project_id,hold_id,id,0,1 from provider_work`;
    await tx`insert into usage_events (workspace_id,project_id,hold_id,attempt_id,supplier,account,receipt,amount_micros,units)
      select a.workspace_id,a.project_id,a.hold_id,a.id,'openai','platform','receipt-24',120,1
      from billable_attempts a join spend_holds h on a.hold_id=h.id where h.status='settled'`;
    await tx`insert into checks (workspace_id,project_id,owner_id,request_key,quote_id,hold_id,input,comparison_id,ordinal)
      select workspace_id,project_id,owner_id,request_key,quote_id,id,'{"funding":"managed"}',gen_random_uuid(),0
      from spend_holds where status='reserved'`;
    await tx`insert into check_attempts (workspace_id,project_id,check_id,attempt_id,account)
      select c.workspace_id,c.project_id,c.id,a.id,'platform' from checks c join billable_attempts a using (hold_id)`;
    await tx`with scheduled_quote as (
      insert into spend_quotes (workspace_id,project_id,set_id,creator_id,data,expires_at)
      select workspace_id,project_id,set_id,creator_id,data,expires_at from spend_quotes where data#>>'{plan,funding}'='managed'
      returning *
    ) insert into schedules (workspace_id,project_id,owner_id,hostname,quote_id,request_key,timing,missed,cap_micros,template,next_due_at)
      select workspace_id,project_id,creator_id,'example.test',id,gen_random_uuid(),'{}','skip',150,'[]',now()
      from scheduled_quote`;
    await tx`insert into assessment_approvals (workspace_id,project_id,id,actor_id,actor_name,funding,mode,quantity,unit_micros,signature)
      select ${w},${p},gen_random_uuid(),'owner','Owner',f,'future',1,150,'before' from unnest(array['trial','customer']) f`;
    await tx`insert into agent_clients (name,redirects) values ('CLI','{http://localhost}')`;
    await tx`insert into agent_grants (client_id,workspace_id,project_id,owner_id,resource,scopes,challenge,redirect_uri,expires_at)
      select id,${w},${p},'owner','/mcp','{read,checks}','challenge','http://localhost',now()+interval '1 day' from agent_clients`;
    await tx`insert into agent_requests (client_id,resource,redirect_uri,challenge,state,scopes,expires_at)
      select client_id,resource,redirect_uri,challenge,'pending',scopes,expires_at from agent_grants`;
  });
}

async function assertCustomerKeys({
  owner,
  runtime,
}: ReturnType<typeof branch>) {
  expect(
    await owner<
      { scopes: string[] }[]
    >`select scopes from agent_grants union all select scopes from agent_requests`,
  ).toEqual([{ scopes: ["read"] }, { scopes: ["read"] }]);
  expect(
    await owner<
      { status: string; reason: string | null; next_due_at: Date | null }[]
    >`select status,reason,next_due_at from schedules`,
  ).toEqual([
    { status: "paused", reason: "CONNECTION_UNAVAILABLE", next_due_at: null },
  ]);
  expect(
    await owner`select id from assessment_approvals where stopped_at is null`,
  ).toHaveLength(0);
  expect(await owner`select work_id from provider_outbox`).toHaveLength(0);
  expect(
    await owner<
      { claim: unknown }[]
    >`select pedicule.claim_check(id) as claim from checks`,
  ).toEqual([{ claim: null }]);
  expect(
    await owner<
      {
        status: string;
        outcome: string;
        hold: string;
        submitted_at: Date | null;
      }[]
    >`select c.status,c.outcome,h.status as hold,a.submitted_at from checks c
      join spend_holds h on h.id=c.hold_id join check_attempts a on a.check_id=c.id`,
  ).toEqual([
    {
      status: "failed",
      outcome: "skipped",
      hold: "released",
      submitted_at: null,
    },
  ]);
  const [project] = await owner`select workspace_id,id from projects`;
  await runtime.begin(async (tx) => {
    await tx`select set_config('pedicule.actor','owner',true),
      set_config('pedicule.workspace',${project.workspace_id},true),set_config('pedicule.project',${project.id},true)`;
    expect(
      await tx<
        {
          funding: string;
          status: string;
          receipt: string;
          amount_micros: number;
        }[]
      >`select h.funding,h.status,u.receipt,u.amount_micros::int from spend_holds h join usage_events u on u.hold_id=h.id`,
    ).toEqual([
      {
        funding: "trial",
        status: "settled",
        receipt: "receipt-24",
        amount_micros: 120,
      },
    ]);
    await expect(
      tx.savepoint(async (sp) => {
        await sp`insert into spend_holds (workspace_id,project_id,quote_id,owner_id,request_key,fingerprint,period,funding,status,amount_micros,units,expires_at)
          select q.workspace_id,q.project_id,q.id,q.creator_id,gen_random_uuid(),'replay','2026-01','customer','reserved',150,1,q.expires_at
          from spend_quotes q join schedules s on s.quote_id=q.id`;
      }),
    ).rejects.toMatchObject({ errno: "42501" });
    await expect(
      tx.savepoint(async (sp) => {
        await sp`insert into spend_quotes (workspace_id,project_id,set_id,creator_id,data,expires_at)
        select workspace_id,project_id,set_id,creator_id,data,expires_at from spend_quotes`;
      }),
    ).rejects.toMatchObject({ errno: "42501" });
  });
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
    const stage24 =
      journal.entries.findIndex(({ tag }) => tag === "0032_agent_access") + 1;
    expect(stage24).toBeGreaterThan(0);
    await migrateThrough(upgrade.url, stage24);
    await seedStage24(upgrade.owner);
    if (stage24 < expected.length - 1)
      await migrateThrough(upgrade.url, expected.length - 1);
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
    await assertCustomerKeys(upgrade);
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
