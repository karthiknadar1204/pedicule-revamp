import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { readMigrationConfig } from "@repo/config";
import { provisionRuntime, runtimeUrl } from "../src/provision";

const fresh = readMigrationConfig(process.env).DATABASE_URL_UNPOOLED;
const upgrade = readMigrationConfig({
  DATABASE_URL_UNPOOLED: process.env.UPGRADE_DATABASE_URL_UNPOOLED,
}).DATABASE_URL_UNPOOLED;
const output = process.argv[2];
if (!output) throw new Error("Missing CI output path");

const shared = new URL(fresh).host === new URL(upgrade).host;
if (fresh === upgrade || (shared && new URL(fresh).hostname !== "127.0.0.1")) {
  throw new Error("Two isolated CI databases are required");
}
const password = randomBytes(32).toString("hex");
const second = shared ? password : randomBytes(32).toString("hex");
await provisionRuntime(fresh, password);
if (!shared) await provisionRuntime(upgrade, second);

for (const [key, value] of Object.entries({
  runtime: runtimeUrl(fresh, password),
  upgrade: runtimeUrl(upgrade, second),
})) {
  console.log(`::add-mask::${new URL(value).password}`);
  console.log(`::add-mask::${value}`);
  appendFileSync(output, `${key}=${value}\n`);
}
