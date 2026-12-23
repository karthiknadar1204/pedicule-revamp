import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig } from "@repo/config";
import type { CurrentUser, Supplier } from "@repo/contracts";
import { eq } from "drizzle-orm";
import { spendingService, type Database } from "../src";
import { connections } from "../src/provider-schema";
import { tenant } from "../src/tenant";

export async function projectCredential(
  api: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
  supplier: Supplier,
  vault: string,
) {
  const { DATABASE_URL } = readDatabaseConfig(process.env);
  if (!["localhost", "127.0.0.1"].includes(new URL(DATABASE_URL).hostname))
    throw new Error("Provider fixtures require isolated PostgreSQL");
  const service = spendingService(api, actor, workspaceId, projectId, vault);
  const key =
    (supplier === "dataforseo" ? randomUUID() + ":" : "") +
    randomBytes(32).toString("base64url");
  const { id, version } = await service.credentials.add({ supplier, key });
  const verifiedModels = [
    ...new Set(
      (await service.targets())
        .filter((t) => t.supplier === supplier)
        .map((t) => t.model),
    ),
  ];
  await tenant(api, actor).scoped(
    workspaceId,
    projectId,
    "write",
    async (tx) => {
      await tx
        .update(connections)
        .set({ status: "verified", verifiedModels })
        .where(eq(connections.id, id));
    },
  );
  return { id, version, key, service };
}
