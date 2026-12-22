import app, { config } from "./index";

const server = Bun.serve({ port: config.API_PORT, fetch: app.fetch });
console.log(
  JSON.stringify({
    service: "api",
    port: server.port,
    revision: config.BUILD_REVISION,
  }),
);
