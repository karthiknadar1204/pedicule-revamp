import { afterAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { eq } from "drizzle-orm";
import {
  authSchema,
  openDatabase,
  readSlackConfig,
  sendSlack,
  slackService,
  slackStatus,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { slackInstallations } from "../src/slack-schema";
import { tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
    throw new Error("Slack tests require isolated PostgreSQL");
const owner = connect(DATABASE_URL_UNPOOLED, 1);
const database = openDatabase(config);
const key = randomBytes(32).toString("base64");
function member(name: string) {
  const id = randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
}
const admin = member("Owner");
const editor = member("Editor");
afterAll(async () => {
  await owner`delete from "user" where id in (${admin.id},${editor.id})`;
  await Promise.all([owner.close(), database.close()]);
});

test("Slack requires complete credentials, project authorization and a verified email before lookup", async () => {
  expect(
    readSlackConfig({ SLACK_CLIENT_ID: "123", SLACK_CLIENT_SECRET: "secret" }),
  ).toBeNull();
  await database.db.insert(authSchema.user).values([admin, editor]);
  const org = workspaceService(database, admin);
  const { id: workspaceId } = await org.createWorkspace("Slack");
  const { id: projectId } = await org.createProject(workspaceId, "Private");
  const other = await org.createProject(workspaceId, "Other");
  const scope = { workspaceId, projectId };
  const { token } = await org.invite(workspaceId, {
    role: "editor",
    email: editor.email,
    projectIds: [projectId],
  });
  await workspaceService(database, editor).accept(token);
  const manager = slackService(database, admin, scope, key);
  const restricted = slackService(database, editor, scope, key);
  await expect(
    restricted.connect("T1", "Example", randomUUID()),
  ).rejects.toMatchObject({ status: 403 });
  const secret = randomUUID();
  await manager.connect("T1", "Example", secret);
  const [stored] =
    await owner`select id,sealed from slack_installations where project_id=${projectId}`;
  expect(stored.sealed).not.toContain(secret);
  const status = () =>
    tenant(database, editor).scoped(workspaceId, projectId, "read", (tx) =>
      slackStatus(tx, scope),
    );
  expect(await status()).toBe("Example");
  await expect(restricted.disconnect()).rejects.toMatchObject({ status: 403 });
  await tenant(database, editor).scoped(
    workspaceId,
    other.id,
    "read",
    async (tx) => {
      expect(await tx.select().from(slackInstallations)).toHaveLength(0);
    },
  );
  await tenant(database, editor).scoped(
    workspaceId,
    projectId,
    "write",
    async (tx) => {
      expect(
        (
          await tx
            .delete(slackInstallations)
            .where(eq(slackInstallations.id, stored.id))
        ).rowCount,
      ).toBe(0);
    },
  );
  await manager.connect("T2", "Second", randomUUID());
  expect(await status()).toBe("Second");
  expect(
    await owner`select id from slack_installations where id=${stored.id}`,
  ).toHaveLength(0);
  const message = {
    ...scope,
    userId: editor.id,
    email: editor.email,
    text: "Report",
    url: "https://example.org/reports",
  };
  const failed = { status: "failed", reason: "SLACK_UNAVAILABLE" } as const;
  expect(
    await sendSlack(database, randomBytes(32).toString("base64"), message),
  ).toEqual(failed);
  expect(
    await sendSlack(database, key, { ...message, email: admin.email }),
  ).toEqual(failed);
  await owner`update "user" set email_verified=false where id=${editor.id}`;
  expect(await sendSlack(database, key, message)).toEqual(failed);
  await owner`update "user" set email_verified=true where id=${editor.id}`;
  await org.removeMember(workspaceId, editor.id);
  expect(await sendSlack(database, key, message)).toEqual(failed);
  await manager.disconnect();
  expect(
    await owner`select id from slack_installations where project_id=${projectId}`,
  ).toHaveLength(0);
});
