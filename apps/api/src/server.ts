import { dispatchAssessments } from "@repo/db";
import app, { config, database, checkSuppliers } from "./index";

const server = Bun.serve({ port: config.API_PORT, fetch: app.fetch });
console.log(
  JSON.stringify({
    service: "api",
    port: server.port,
    revision: config.BUILD_REVISION,
  }),
);

let dispatch: Promise<void> | undefined;
const timer = setInterval(() => {
  if (dispatch) return;
  dispatch = dispatchAssessments(
    database,
    config.PROVIDER_VAULT_KEY,
    checkSuppliers,
  )
    .then(() => undefined)
    .catch(() =>
      console.error(JSON.stringify({ event: "assessment_dispatch_failed" })),
    )
    .finally(() => {
      dispatch = undefined;
    });
}, 4000);

async function stop() {
  clearInterval(timer);
  await dispatch;
  await server.stop();
  await database.close();
  process.exit(0);
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
