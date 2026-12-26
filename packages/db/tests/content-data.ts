import { randomUUID } from "node:crypto";
import { readMigrationConfig } from "@repo/config";
import { resourceId } from "@repo/contracts";
import { and, eq } from "drizzle-orm";
import { openDatabase } from "../src";
import { challenges, contentIdeas, siteProfiles } from "../src/schema";
import { required } from "../src/tenant";

const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
if (
  !["localhost", "127.0.0.1"].includes(new URL(DATABASE_URL_UNPOOLED).hostname)
)
  throw new Error("Content fixtures require local PostgreSQL");

const db = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const workspaceId = resourceId.parse(process.argv[2]);
const projectId = resourceId.parse(process.argv[3]);
const scope = { workspaceId, projectId };

try {
  const rows = await db.db.transaction(async (tx) => {
    const profile = required(
      (
        await tx
          .select()
          .from(siteProfiles)
          .where(
            and(
              eq(siteProfiles.workspaceId, workspaceId),
              eq(siteProfiles.projectId, projectId),
            ),
          )
      )[0],
    );
    await tx.insert(challenges).values({
      ...scope,
      hostname: profile.hostname,
      method: "dns",
      value: randomUUID(),
      verifiedAt: new Date(),
    });
    if (process.argv[4] === "empty") return [];
    const fields = { ...scope, site: profile.url };
    return tx
      .insert(contentIdeas)
      .values([
        {
          ...fields,
          keyword: "monthly bank reconciliation",
          title: "How to reconcile a bank statement",
          source: "discovery",
          status: process.argv[4] === "scheduled" ? "scheduled" : "approved",
          startedAt: process.argv[4] === "scheduled" ? new Date() : null,
          volume: 280,
          difficulty: 0,
          fit: 0.92,
          position: 1,
        },
        {
          ...fields,
          keyword: "vendor payment workflows",
          title: "Track supplier payments",
          source: "owner",
          status: "approved",
          position: 2,
        },
        {
          ...fields,
          keyword: "employee expense report",
          title: "Prepare an expense report",
          source: "agent",
          status: "pending",
        },
        {
          ...fields,
          keyword: "client invoice reminders",
          title: "Send invoice reminders",
          source: "search",
          status: "parked",
          reason: "Saved for a later date",
        },
        {
          ...fields,
          keyword: "archived accounts",
          title: "Archive old accounts",
          source: "discovery",
          status: "rejected",
          reason: "No audience fit",
        },
      ])
      .returning({
        id: contentIdeas.id,
        title: contentIdeas.title,
        status: contentIdeas.status,
      });
  });
  console.log(JSON.stringify(rows));
} finally {
  await db.close();
}
