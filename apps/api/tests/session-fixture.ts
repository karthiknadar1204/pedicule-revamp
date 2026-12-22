import { env } from "node:process";
import { readAuthConfig, readDatabaseConfig } from "@repo/config";
import { openDatabase } from "@repo/db";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { createAuth } from "../src/auth";

const config = readDatabaseConfig(process.env);
if (
  !["127.0.0.1", "localhost"].includes(new URL(config.DATABASE_URL).hostname)
) {
  throw new Error("Session fixtures require local PostgreSQL");
}

const database = openDatabase(config);
try {
  const auth = createAuth(readAuthConfig(process.env), database);
  const { test, internalAdapter } = await betterAuth({
    ...auth.options,
    plugins: [testUtils()],
  }).$context;
  const { id, name, email } = await test.saveUser(
    test.createUser({ emailVerified: true }),
  );
  let preserve = false;
  try {
    const cookies = await test.getCookies({ userId: id });
    const expired = await test.login({ userId: id });
    await internalAdapter.updateSession(expired.token, {
      expiresAt: new Date(0),
    });
    const fixture = {
      user: { id, name, email },
      cookies,
      expired: expired.cookies,
    };
    await Bun.write(Bun.stdout, JSON.stringify(fixture) + "\n");
    const command = await Bun.stdin.text();
    preserve = env.PEDICULE_LIVE_TEST === "1" && command === "preserve";
  } finally {
    if (!preserve) await test.deleteUser(id);
  }
} finally {
  await database.close();
}
