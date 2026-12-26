import app, { config, database, dispatchers } from "./index";

const server = Bun.serve({
  hostname: process.env.INNGEST_DEV === "1" ? "127.0.0.1" : undefined,
  port: config.API_PORT,
  fetch(request, server) {
    if (
      request.method === "POST" &&
      new URL(request.url).pathname === "/api/inngest"
    )
      server.timeout(request, 0);
    return app.fetch(request);
  },
  idleTimeout: 45,
});
console.log(
  JSON.stringify({
    service: "api",
    port: server.port,
    revision: config.BUILD_REVISION,
  }),
);

for (const loop of dispatchers) loop.start();

async function stop() {
  await Promise.all([server.stop(), ...dispatchers.map((loop) => loop.stop())]);
  await database.close();
  process.exit(0);
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
