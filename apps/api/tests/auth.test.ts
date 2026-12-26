import { expect, test } from "bun:test";
import { readDatabaseConfig } from "@repo/config";
import { mePath } from "@repo/contracts";
import { openDatabase } from "@repo/db";
import { createAuth } from "../src/auth";
import { authRoutes } from "../src/auth-routes";
import { createApp } from "../src/app";

const origin = "https://app.example.org";
const startPath = "/api/auth/sign-in/social";
const signIn = { provider: "google", callbackURL: "/dashboard" };

function testAuth(database: ReturnType<typeof openDatabase>) {
  return createAuth(
    {
      BETTER_AUTH_URL: origin,
      BETTER_AUTH_SECRET: crypto.randomUUID(),
      GOOGLE_CLIENT_ID: "integration.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: crypto.randomUUID(),
    },
    database,
  );
}

test("Google sign-in requests only identity and handles cancellation without a session", async () => {
  const database = openDatabase(readDatabaseConfig(process.env));
  const auth = testAuth(database);
  const app = createApp("auth-test", database).route(
    "/",
    authRoutes(auth, database),
  );
  const post = (path: string, source: string, body: object) =>
    app.request(origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: source },
      body: JSON.stringify(body),
    });
  try {
    for (const path of [startPath, "/api/auth/sign-out"]) {
      const blocked = await post(path, "https://untrusted.example", signIn);
      expect(blocked.status).toBe(403);
    }
    for (const params of [
      { callbackURL: "https://untrusted.example" },
      { callbackURL: "/unexpected" },
      { callbackURL: "/invite?redirect=untrusted" },
      { errorCallbackURL: "https://untrusted.example" },
      { newUserCallbackURL: "//untrusted.example" },
      { scopes: ["https://www.googleapis.com/auth/analytics.readonly"] },
      { additionalParams: { include_granted_scopes: "true" } },
    ]) {
      const response = await post(startPath, origin, { ...signIn, ...params });
      expect([400, 403]).toContain(response.status);
      expect(response.headers.has("Location")).toBe(false);
      expect(response.headers.has("Set-Cookie")).toBe(false);
    }
    expect((await post("/api/auth/link-social", origin, signIn)).status).toBe(
      404,
    );
    const start = await post(startPath, origin, signIn);
    expect(start.status).toBe(200);
    const { url } = (await start.json()) as { url: string };
    const google = new URL(url);
    expect(google.origin).toBe("https://accounts.google.com");
    const query = google.searchParams;
    expect(query.get("scope")?.split(" ").sort()).toEqual([
      "email",
      "openid",
      "profile",
    ]);
    expect(query.has("include_granted_scopes")).toBe(false);
    expect(query.get("code_challenge_method")).toBe("S256");
    expect(query.get("redirect_uri")).toBe(
      origin + "/api/auth/callback/google",
    );
    const stateCookie = start.headers.get("set-cookie")!;
    expect(stateCookie).toContain("Secure");
    expect(stateCookie).toContain("HttpOnly");
    const callback = new URL(query.get("redirect_uri")!);
    callback.searchParams.set("state", query.get("state")!);
    callback.searchParams.set("error", "access_denied");
    const cookie = stateCookie.split(";")[0]!;
    const cancel = await app.request(callback.href, { headers: { cookie } });
    expect(cancel.status).toBe(302);
    expect(cancel.headers.get("location")).toBe(
      origin + "/sign-in/error?error=access_denied",
    );
    const me = await app.request(origin + mePath, { headers: { cookie } });
    expect(me.status).toBe(401);
    expect(me.headers.get("cache-control")).toContain("no-store");
  } finally {
    await database.close();
  }
}, 20_000);

test("account creation and repeat sign-in keep the identity without provider tokens", async () => {
  const database = openDatabase(readDatabaseConfig(process.env));
  try {
    const auth = testAuth(database);
    const { internalAdapter } = await auth.$context;
    const identity = { providerId: "google", accountId: crypto.randomUUID() };
    const tokens = {
      accessToken: crypto.randomUUID(),
      refreshToken: crypto.randomUUID(),
      idToken: crypto.randomUUID(),
      accessTokenExpiresAt: new Date(),
      refreshTokenExpiresAt: new Date(),
    };
    const { user, account } = await internalAdapter.createOAuthUser(
      {
        email: crypto.randomUUID() + "@example.org",
        emailVerified: true,
        name: "Integration test",
      },
      { ...identity, ...tokens },
    );
    try {
      const expected = {
        ...identity,
        userId: user.id,
        accessToken: null,
        refreshToken: null,
        idToken: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
      };
      expect(await internalAdapter.findAccountByKey(identity)).toMatchObject(
        expected,
      );
      await internalAdapter.updateAccount(account.id, tokens);
      expect(await internalAdapter.findAccountByKey(identity)).toMatchObject(
        expected,
      );
    } finally {
      await internalAdapter.deleteUser(user.id);
    }
  } finally {
    await database.close();
  }
});

test("expired GitHub returns drop all callback parameters before sign-in", async () => {
  const database = openDatabase(readDatabaseConfig(process.env));
  try {
    const app = createApp("expired-github", database).route(
      "/",
      authRoutes(testAuth(database), database),
    );
    for (const name of ["callback", "installed"]) {
      const result = await app.request(
        origin +
          "/api/v1/github/" +
          name +
          "?code=expired&installation_id=12&state=replay",
      );
      expect(result.status).toBe(303);
      expect(result.headers.get("location")).toBe(
        origin + "/start?github=error",
      );
      expect(result.headers.get("referrer-policy")).toBe("no-referrer");
    }
    expect((await app.request(origin + "/api/v1/setup")).status).toBe(401);
  } finally {
    await database.close();
  }
});
