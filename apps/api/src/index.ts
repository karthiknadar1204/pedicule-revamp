import { readApiConfig, readAuthConfig, readGoogleConfig } from "@repo/config";
import { slackInteractions } from "./slack-routes";
import { readSlackConfig, openDatabase } from "@repo/db";
import { providerWebhooks } from "./provider-webhooks";
import { siteIngest } from "./site-event-routes";
import { createApp } from "./app";
import { authRoutes } from "./auth-routes";
import { createAuth } from "./auth";

export const config = readApiConfig(process.env);
export const database = openDatabase(config);
export const auth = createAuth(readAuthConfig(process.env), database);
export const checkSuppliers =
  config.CHECK_PLATFORM_ENABLED === "1"
    ? (config.CHECK_PLATFORM_SUPPLIERS ?? ["openai"])
    : [];
const slack = readSlackConfig(process.env);
export default createApp(config.BUILD_REVISION, database)
  .route(
    "/api/webhooks/slack",
    slackInteractions(database, slack, config.PROVIDER_VAULT_KEY),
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
      checkSuppliers,
      readGoogleConfig(process.env),
      slack,
    ),
  );
