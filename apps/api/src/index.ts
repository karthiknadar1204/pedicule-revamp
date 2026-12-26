import { githubWebhook } from "./setup-github-webhook";
import { createWorkflows } from "./workflows";
import { readApiConfig, readAuthConfig, readGoogleConfig } from "@repo/config";
import { slackInteractions } from "./slack-routes";
import { mailWebhooks } from "./mail-webhooks";
import {
  deliveryConfig,
  dispatchAssessments,
  dispatchNotifications,
  readSlackConfig,
  openDatabase,
  workflowProvider,
} from "@repo/db";
import { providerWebhooks } from "./provider-webhooks";
import { siteIngest } from "./site-event-routes";
import { createApp } from "./app";
import { dispatchLoop } from "./dispatch";
import { authRoutes } from "./auth-routes";
import { createAuth } from "./auth";

export const config = readApiConfig(process.env);
export const database = openDatabase(config);
export const auth = createAuth(readAuthConfig(process.env), database);
export const workflows = createWorkflows(
  database,
  config.PROVIDER_VAULT_KEY,
  process.env,
  workflowProvider,
);
const notifications = deliveryConfig(
  process.env,
  auth.options.baseURL,
  config.PROVIDER_VAULT_KEY,
);
const slack = readSlackConfig(process.env);
export const dispatchers = [
  dispatchLoop("assessments", 4000, 30_000, () =>
    dispatchAssessments(database, config.PROVIDER_VAULT_KEY),
  ),
  dispatchLoop("reports", 10_000, 30_000, () =>
    dispatchNotifications(database, notifications),
  ),
];
export default createApp(config.BUILD_REVISION, database, ...dispatchers)
  .all("/api/inngest", (c) => workflows.handle(c.req.raw))
  .route(
    "/api/webhooks/slack",
    slackInteractions(database, slack, config.PROVIDER_VAULT_KEY),
  )
  .route(
    "/api/webhooks/resend",
    mailWebhooks(database, process.env.RESEND_WEBHOOK_SECRET),
  )
  .route(
    "/api/webhooks/github",
    githubWebhook(database, process.env, workflows),
  )
  .route("/api/ingest", siteIngest(database))
  .route(
    "/api/webhooks",
    providerWebhooks(database, config.OPENAI_WEBHOOK_SECRET),
  )
  .route(
    "/",
    authRoutes(
      auth,
      database,
      config.PROVIDER_VAULT_KEY,
      readGoogleConfig(process.env),
      slack,
      { email: notifications.email, slack: notifications.slack },
      workflows,
    ),
  );
