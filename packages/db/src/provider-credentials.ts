import { randomUUID } from "node:crypto";
import { articleModel, isRouter } from "@repo/contracts";
import type {
  ConnectionInput,
  CurrentUser,
  ProviderConnection,
  RotateInput,
  VerifyInput,
  VersionInput,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { connections } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import {
  authorize,
  required,
  setScope,
  tenant,
  WorkspaceError,
  type Tx,
} from "./tenant";
import { sealSecret, openSecret } from "./vault";
import { validateProvider, verificationTargets } from "./verify-provider";
import { providerVerifications } from "./verification-schema";
import { projects } from "./workspace-schema";

type Identity = ProviderScope &
  Pick<ProviderConnection, "id" | "ownerId" | "supplier" | "version">;
type Credential = typeof connections.$inferSelect;

function identity(row: Identity) {
  return Buffer.from(
    JSON.stringify([
      row.workspaceId.toLowerCase(),
      row.projectId.toLowerCase(),
      row.id.toLowerCase(),
      row.ownerId,
      row.supplier,
      row.version,
    ]),
  );
}

function seal(row: Identity, key: string, vaultKey: string | undefined) {
  if (row.supplier === "dataforseo" && !/^[^:\s]+:\S+$/.test(key))
    throw new WorkspaceError(400, "INVALID_INPUT");
  return {
    sealed: sealSecret(identity(row), key, vaultKey),
    masked: "••••" + (row.supplier === "dataforseo" ? row.id : key).slice(-4),
    verifiedModels: [],
    status: "unverified" as const,
  };
}

export type EncryptedKey = Identity & { sealed: string | null };
export function openCredential(
  row: EncryptedKey,
  vaultKey: string | undefined,
) {
  if (!row.sealed) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  return openSecret(identity(row), row.sealed, vaultKey);
}

const publicFields = {
  id: connections.id,
  projectId: connections.projectId,
  ownerId: connections.ownerId,
  supplier: connections.supplier,
  version: connections.version,
  masked: connections.masked,
  status: connections.status,
  verifiedModels: connections.verifiedModels,
  updatedAt: connections.updatedAt,
};

function display(
  row: Omit<Credential, "workspaceId" | "sealed">,
): ProviderConnection {
  const {
    id,
    projectId,
    ownerId,
    supplier,
    version,
    masked,
    status,
    verifiedModels,
    updatedAt,
  } = row;
  return {
    id,
    projectId,
    ownerId,
    supplier,
    version,
    masked,
    status,
    verifiedModels,
    updatedAt: updatedAt.toISOString(),
  };
}

async function find(tx: Tx, scope: ProviderScope, id: string) {
  const [row] = await tx
    .select({
      connection: connections,
      granted: sql<boolean>`pedicule.connection_granted(${connections.workspaceId},${connections.projectId},${connections.ownerId})`,
    })
    .from(connections)
    .where(and(matches(scope, connections), eq(connections.id, id)));
  return required(row);
}

export async function openAIConnection(
  tx: Tx,
  scope: ProviderScope,
  model: string,
) {
  const [connection] = await tx
    .select({ id: connections.id, version: connections.version })
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        eq(connections.supplier, "openai"),
        eq(connections.status, "verified"),
        sql`${connections.verifiedModels} ? ${model}`,
        sql`pedicule.connection_granted(${scope.workspaceId},${scope.projectId},${connections.ownerId})`,
      ),
    )
    .orderBy(desc(connections.updatedAt), desc(connections.id))
    .limit(1);
  return connection;
}

export function projectOpenAIKey(
  database: Database,
  actor: Pick<CurrentUser, "id">,
  workspaceId: string,
  projectId: string,
  vaultKey: string | undefined,
) {
  const scope = { workspaceId, projectId };
  return database.db.transaction(async (tx) => {
    await setScope(tx, actor.id, workspaceId, projectId, "");
    const { rows } = await tx.execute<{ owner: boolean }>(
      sql`select pedicule.owns(${workspaceId}) as owner from projects
         where workspace_id=${workspaceId} and id=${projectId}`,
    );
    if (!rows[0]?.owner) throw new WorkspaceError(403, "FORBIDDEN");
    const key = await openAIConnection(tx, scope, articleModel);
    if (!key) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
    const { connection, granted } = await find(tx, scope, key.id);
    if (
      !granted ||
      key.version !== connection.version ||
      connection.status !== "verified"
    )
      throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
    return openCredential(connection, vaultKey);
  });
}

export async function usableConnection(
  tx: Tx,
  scope: ProviderScope,
  id: string,
  vaultKey: string | undefined,
) {
  const { connection, granted } = await find(tx, scope, id);
  if (!granted || connection.status !== "verified")
    throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  openCredential(connection, vaultKey);
  return display(connection);
}

export function credentialService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
  vaultKey: string | undefined,
) {
  const scope = { workspaceId, projectId };
  const { scoped } = tenant(database, actor);
  function manage<T>(mode: "read" | "write", action: (tx: Tx) => Promise<T>) {
    return scoped(workspaceId, projectId, mode, async (tx, role) => {
      const [entry] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.workspaceId, workspaceId),
            eq(projects.id, projectId),
          ),
        );
      required(entry);
      authorize(role, "connections.manage");
      return action(tx);
    });
  }

  function list() {
    return manage("read", async (tx) => {
      const rows = await tx
        .select(publicFields)
        .from(connections)
        .where(matches(scope, connections))
        .orderBy(desc(connections.updatedAt), connections.id);
      return rows.map(display);
    });
  }

  function add({ supplier, key }: ConnectionInput) {
    return manage("write", async (tx) => {
      const row = {
        ...scope,
        id: randomUUID(),
        ownerId: actor.id,
        supplier,
        version: 1,
      };
      const [created] = await tx
        .insert(connections)
        .values({ ...row, ...seal(row, key, vaultKey) })
        .returning(publicFields);
      return display(required(created));
    });
  }

  async function current(
    tx: Tx,
    id: string,
    version: number,
    requireGrant: boolean,
  ) {
    const { connection, granted } = await find(tx, scope, id);
    if (connection.version !== version)
      throw new WorkspaceError(409, "STALE_CONNECTION");
    if (connection.status === "revoked" || (requireGrant && !granted))
      throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
    return connection;
  }

  async function save(
    tx: Tx,
    row: Credential,
    fields: Partial<
      Pick<
        Credential,
        | "sealed"
        | "masked"
        | "verifiedModels"
        | "status"
        | "version"
        | "ownerId"
      >
    >,
  ) {
    const [updated] = await tx
      .update(connections)
      .set({ ...fields, updatedAt: sql`clock_timestamp()` })
      .where(
        and(
          matches(scope, connections),
          eq(connections.id, row.id),
          eq(connections.version, row.version),
        ),
      )
      .returning(publicFields);
    if (!updated) throw new WorkspaceError(409, "STALE_CONNECTION");
    return display(updated);
  }

  async function validate(id: string, input: VerifyInput | RotateInput) {
    const { version, targetId } = input;
    const replacing = "key" in input;
    const { row, targets } = await manage("read", async (tx) => {
      const row = await current(tx, id, version, !replacing);
      return {
        row,
        targets: await verificationTargets(tx, row.supplier, targetId),
      };
    });
    const next = { ownerId: actor.id, version: version + 1 };
    const candidate = replacing
      ? seal({ ...row, ...next }, input.key, vaultKey)
      : null;
    const key = replacing ? input.key : openCredential(row, vaultKey);
    const { supplier } = row;
    const { models, receipt } = await validateProvider(supplier, key, targets);
    if (receipt) {
      const { searchCalls, ...usage } = receipt;
      await manage("write", async (tx) => {
        await tx.insert(providerVerifications).values({
          ...scope,
          connectionId: id,
          version: replacing ? next.version : version,
          supplier,
          searches: searchCalls,
          ...usage,
        });
      });
    }
    if (!models.length) throw new WorkspaceError(409, "VALIDATION_FAILED");
    return manage("write", async (tx) => {
      const active = await current(tx, id, version, !replacing);
      if (
        !isRouter(supplier) &&
        replacing &&
        active.verifiedModels.some((model) => !models.includes(model))
      )
        throw new WorkspaceError(409, "VALIDATION_FAILED");
      const verifiedModels =
        !replacing && isRouter(supplier)
          ? [...new Set([...active.verifiedModels, ...models])]
          : models;
      return save(tx, active, {
        ...(candidate && { ...candidate, ...next }),
        verifiedModels,
        status: "verified",
      });
    });
  }
  function rotate(id: string, input: RotateInput) {
    return validate(id, input);
  }

  function revoke(id: string, { version }: VersionInput) {
    return manage("write", async (tx) => {
      const row = await current(tx, id, version, false);
      return save(tx, row, {
        version: version + 1,
        status: "revoked",
        sealed: null,
        verifiedModels: [],
      });
    });
  }

  function verify(id: string, input: VerifyInput) {
    return validate(id, input);
  }

  return { list, add, rotate, revoke, verify };
}
