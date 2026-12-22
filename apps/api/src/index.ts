import { readApiConfig } from "@repo/config";
import { createApp } from "./app";

const config = readApiConfig(process.env);
const app = createApp(config.BUILD_REVISION);

if (import.meta.main) {
  const server = Bun.serve({ port: config.API_PORT, fetch: app.fetch });
  console.log(
    JSON.stringify({
      service: "api",
      port: server.port,
      revision: config.BUILD_REVISION,
    }),
  );
}

export default app;
