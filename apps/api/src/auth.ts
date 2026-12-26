import type { readAuthConfig } from "@repo/config";
import { authSchema, type Database } from "@repo/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";

async function discardProviderTokens() {
  return {
    data: {
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
    },
  };
}

export function createAuth(
  config: ReturnType<typeof readAuthConfig>,
  database: Database,
) {
  return betterAuth({
    appName: "Pedicule",
    baseURL: config.BETTER_AUTH_URL,
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: [config.BETTER_AUTH_URL],
    database: drizzleAdapter(database.db, {
      provider: "pg",
      schema: authSchema,
      transaction: true,
    }),
    socialProviders: {
      google: {
        clientId: config.GOOGLE_CLIENT_ID,
        clientSecret: config.GOOGLE_CLIENT_SECRET,
        includeGrantedScopes: false,
      },
    },
    advanced: { useSecureCookies: config.BETTER_AUTH_URL.startsWith("https:") },
    session: { cookieCache: { enabled: false } },
    account: { encryptOAuthTokens: true },
    databaseHooks: {
      account: {
        create: { before: discardProviderTokens },
        update: { before: discardProviderTokens },
      },
    },
    onAPIError: { errorURL: config.BETTER_AUTH_URL + "/sign-in/error" },
    hooks: {
      before: createAuthMiddleware(async ({ path, body }) => {
        if (path !== "/sign-in/social") return;
        if (
          body.provider !== "google" ||
          (!["/dashboard", "/invite", "/start?resume=1"].includes(
            body.callbackURL,
          ) &&
            !/^\/agents\/consent\?request=[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(
              body.callbackURL,
            )) ||
          Object.keys(body).some(
            (key) => !["provider", "callbackURL"].includes(key),
          )
        ) {
          throw new APIError("BAD_REQUEST", {
            message: "Invalid Google sign-in request",
          });
        }
      }),
    },
  });
}
