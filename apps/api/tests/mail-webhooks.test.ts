import { afterAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig } from "@repo/config";
import { authSchema, openDatabase, workspaceService } from "@repo/db";
import { Webhook } from "standardwebhooks";
import { createApp } from "../src/app";
import { mailWebhooks } from "../src/mail-webhooks";

const config = readDatabaseConfig(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname))
  throw new Error("Mail webhook tests require isolated PostgreSQL");
const database = openDatabase(config);
const key = "whsec_" + randomBytes(32).toString("base64");
const signer = new Webhook(key);
const path = "/api/webhooks/resend";
const app = createApp("mail-test", database).route(
  path,
  mailWebhooks(database, key),
);
const user = {
  id: randomUUID(),
  name: "Reports",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};

afterAll(async () => {
  await database.db.$client.query('delete from "user" where id=$1', [user.id]);
  await database.close();
});

function request(event: object, timestamp: Date) {
  const body = JSON.stringify(event);
  const id = "msg_" + randomUUID();
  const headers = {
    "svix-id": id,
    "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
    "svix-signature": signer.sign(id, timestamp, body),
  };
  return { method: "POST", headers, body };
}

test("Receipts require a fresh signature on the raw event and valid message and delivery IDs", async () => {
  const event = { type: "email.delivered", data: { email_id: randomUUID() } };
  const valid = request(event, new Date());
  expect(
    (await app.request(path, { method: "POST", body: valid.body })).status,
  ).toBe(401);
  expect(
    (await app.request(path, { ...valid, body: valid.body + " " })).status,
  ).toBe(401);
  expect(
    (await app.request(path, request(event, new Date(Date.now() - 600000))))
      .status,
  ).toBe(401);
  expect(
    (await app.request(path, request({ type: "email.opened" }, new Date())))
      .status,
  ).toBe(204);
  for (const data of [
    { email_id: "bad" },
    { ...event.data, tags: { delivery: "bad" } },
  ]) {
    expect(
      (await app.request(path, request({ ...event, data }, new Date()))).status,
    ).toBe(400);
  }
});

test("A receipt recovers an uncertain email once and preserves later bounce and complaint outcomes", async () => {
  await database.db.insert(authSchema.user).values(user);
  const org = workspaceService(database, user);
  const { id: w } = await org.createWorkspace("Mail");
  const { id: p } = await org.createProject(w, "Delivery");
  async function scoped(sql: string, params: string[]) {
    const client = await database.db.$client.connect();
    try {
      await client.query("begin");
      await client.query(
        "select set_config('pedicule.actor',$1,true),set_config('pedicule.workspace',$2,true),set_config('pedicule.project',$3,true)",
        [user.id, w, p],
      );
      const result = await client.query<{
        status: string;
        external_id: string | null;
      }>(sql, params);
      await client.query("commit");
      return result.rows;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }
  const insert = async (channel: string) => {
    const id = randomUUID();
    await scoped(
      `insert into deliveries(workspace_id,project_id,user_id,id,key,channel,subject,body,alert_ids,status,due_at)
       values($1,$2,$3,$4::uuid,$4::uuid::text,$5,'Report','Summary','{}','uncertain',now()+interval '1 day')`,
      [w, p, user.id, id, channel],
    );
    return id;
  };
  const status = async (id: string) =>
    (
      await scoped("select status,external_id from deliveries where id=$1", [
        id,
      ])
    )[0]!;
  const hook = async (type: string, message: string, id?: string) => {
    const event = {
      type: "email." + type,
      data: { email_id: message, tags: id ? { delivery: id } : undefined },
    };
    const payload = request(event, new Date());
    expect((await app.request(path, payload)).status).toBe(204);
    return payload;
  };
  const email = await insert("email");
  const message = randomUUID();
  await hook("delivered", message);
  expect((await status(email)).status).toBe("uncertain");
  const delivered = await hook("delivered", message, email);
  expect((await app.request(path, delivered)).status).toBe(204);
  await hook("sent", message);
  await hook("failed", randomUUID(), email);
  expect(await status(email)).toEqual({
    status: "delivered",
    external_id: message,
  });
  await hook("complained", message);
  await hook("delivered", message);
  expect((await status(email)).status).toBe("bounced");
  const slack = await insert("slack");
  await hook("delivered", randomUUID(), slack);
  expect(await status(slack)).toEqual({
    status: "uncertain",
    external_id: null,
  });
  for (const [type, result] of [
    ["bounced", "bounced"],
    ["failed", "failed"],
    ["suppressed", "failed"],
  ] as const) {
    const id = await insert("email");
    const external = randomUUID();
    await hook("sent", external, id);
    expect((await status(id)).status).toBe("sent");
    await hook(type, external);
    expect(await status(id)).toEqual({ status: result, external_id: external });
  }
});
