import app, { config, database } from "./index";

const server = Bun.serve({ port: config.API_PORT, fetch: app.fetch });
console.log(
  JSON.stringify({
    service: "api",
    port: server.port,
    revision: config.BUILD_REVISION,
  }),
);

async function stop() {
  await server.stop();
  await database.close();
  process.exit(0);
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
