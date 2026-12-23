import { runPublication } from "./publication/run";
import { appCredentials } from "@repo/github";
import { githubHooks } from "./github-routes";
import { readApiConfig, readAuthConfig, readGoogleConfig } from "@repo/config";
import { slackInteractions } from "./slack-routes";
import { mailWebhooks } from "./mail-webhooks";
import {
  deliveryConfig,
  dispatchAssessments,
  dispatchContent,
  dispatchWriting,
  dispatchNotifications,
  readSlackConfig,
  openDatabase,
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
const notifications = deliveryConfig(
  process.env,
  auth.options.baseURL,
  config.PROVIDER_VAULT_KEY,
);
const slack = readSlackConfig(process.env);
const publishing = appCredentials(process.env);
const vault = config.PROVIDER_VAULT_KEY;
export const dispatchers = [
  ...(publishing && vault
    ? [
        dispatchLoop("publication", 12000, 1200000, () =>
          runPublication(database, vault, publishing),
        ),
      ]
    : []),
  dispatchLoop("content", 15_000, 90_000, () => dispatchContent(database)),
  ...(config.PROVIDER_VAULT_KEY
    ? [dispatchLoop("writing", 15_000, 90_000, () => dispatchWriting(database))]
    : []),
  dispatchLoop("assessments", 4000, 30_000, () =>
    dispatchAssessments(database, config.PROVIDER_VAULT_KEY),
  ),
  dispatchLoop("reports", 10_000, 30_000, () =>
    dispatchNotifications(database, notifications),
  ),
];
export default createApp(config.BUILD_REVISION, database, ...dispatchers)
  .route(
    "/api/webhooks/github",
    githubHooks(database, process.env.GITHUB_APP_WEBHOOK_SECRET),
  )
  .route(
    "/api/webhooks/slack",
    slackInteractions(database, slack, config.PROVIDER_VAULT_KEY),
  )
  .route(
    "/api/webhooks/resend",
    mailWebhooks(database, process.env.RESEND_WEBHOOK_SECRET),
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
    ),
  );
