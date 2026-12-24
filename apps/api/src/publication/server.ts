import { readApiConfig } from "@repo/config";
import { openDatabase } from "@repo/db";
import { appCredentials } from "@repo/github";
import { serve } from "inngest/bun";
import { publicationFunction } from "./run";
import { publicationClient } from "./events";
import { sandboxProvider } from "./sandbox";

const config = readApiConfig(process.env);
const app = appCredentials(process.env);
const vault = config.PROVIDER_VAULT_KEY;
const client = publicationClient(process.env);
if (
  !client ||
  (process.env.INNGEST_DEV !== "1" && !process.env.INNGEST_SIGNING_KEY)
)
  throw new Error("Configure Inngest event and signing keys for publication");
if (!app || !vault)
  throw new Error("GitHub App and provider vault required for publication");
const port = Number(process.env.INNGEST_PUBLISHER_PORT ?? 8291);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("Invalid INNGEST_PUBLISHER_PORT");
const backend = sandboxProvider();
if (backend === "agent37" && !process.env.AGENT37_API_KEY)
  throw new Error("Agent37 requires an API key");
const database = openDatabase(config);
const handle = serve({
  client,
  functions: [publicationFunction(client, { app, vault, database })],
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch(req, server) {
    if (
      new URL(req.url).pathname !== "/api/inngest" ||
      req.headers.has("origin")
    )
      return new Response(null, { status: 404 });
    server.timeout(req, 0);
    return handle(req);
  },
});
console.log(
  JSON.stringify({ service: "publisher", backend, port: server.port }),
);
async function stop() {
  await server.stop();
  await database.close();
  process.exit(0);
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
