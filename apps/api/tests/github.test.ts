import { afterAll, expect, test } from "bun:test";
import { createHmac, randomBytes } from "node:crypto";
import { readDatabaseConfig } from "@repo/config";
import { openDatabase } from "@repo/db";
import { createApp } from "../src/app";
import { githubHooks } from "../src/github-routes";

const config = readDatabaseConfig(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname))
  throw new Error("GitHub events require local PostgreSQL");
const db = openDatabase(config);
const secret = randomBytes(32).toString("hex");
const path = "/api/webhooks/github";
const app = createApp("github-events", db).route(path, githubHooks(db, secret));
afterAll(() => db.close());
test("GitHub repository removal and suspension authenticate the raw payload before delivery", async () => {
  const post = (event: string, body: string, signed: string) =>
    app.request(path, {
      method: "POST",
      headers: {
        "X-GitHub-Event": event,
        "X-Hub-Signature-256":
          "sha256=" + createHmac("sha256", secret).update(signed).digest("hex"),
      },
      body,
    });
  const removal = JSON.stringify({
    action: "removed",
    installation: { id: 97002004 },
    repositories_removed: [{ id: 9511012 }],
  });
  expect(
    (await post("installation_repositories", removal + " ", removal)).status,
  ).toBe(401);
  expect(
    (await post("installation_repositories", removal, removal)).status,
  ).toBe(204);
  expect(
    (await post("installation_repositories", removal, removal)).status,
  ).toBe(204);
  const paused = JSON.stringify({
    action: "suspend",
    installation: { id: 97002004 },
  });
  expect((await post("installation", paused, paused)).status).toBe(204);
  expect((await post("installation", "{}", "{}")).status).toBe(400);
  expect((await post("ping", "{}", "{}")).status).toBe(204);
});
