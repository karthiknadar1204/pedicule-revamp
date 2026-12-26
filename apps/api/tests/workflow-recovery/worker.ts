import { openDatabase } from "@repo/db";
import { createWorkflows } from "../../src/workflows";
import { ledger, localDatabase } from "./local";

const [port, table, stopAfterAcceptance] = process.argv.slice(2);
const vault = process.env.PROVIDER_VAULT_KEY;
if (!port || !table || !vault)
  throw new Error("Missing recovery worker parameters");
const { config, sql } = localDatabase();
const database = openDatabase(config);
const provider = ledger(sql, table).provider(stopAfterAcceptance);
const workflow = createWorkflows(database, vault, process.env, provider);

Bun.serve({
  port: Number(port),
  hostname: "127.0.0.1",
  fetch: workflow.handle,
});
