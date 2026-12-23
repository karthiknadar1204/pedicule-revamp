import { dispatchNotifications, dispatchAssessments } from "@repo/db";
import app, { config, database, checkSuppliers, notifications } from "./index";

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

let notices: Promise<void> | undefined;
function dispatchReports() {
  if (notices) return;
  notices = dispatchNotifications(database, notifications)
    .then(() => undefined)
    .catch(() =>
      console.error(JSON.stringify({ event: "report_dispatch_failed" })),
    )
    .finally(() => {
      notices = undefined;
    });
}
const reportsTimer = setInterval(dispatchReports, 10000);
async function stop() {
  clearInterval(reportsTimer);
  await notices;
  clearInterval(timer);
  await dispatch;
  await server.stop();
  await database.close();
  process.exit(0);
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
