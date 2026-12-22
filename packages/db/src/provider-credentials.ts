import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { routerMaxPrice, routerModel } from "@repo/contracts";
import type {
  ConnectionInput,
  CurrentUser,
  ProviderConnection,
  RotateInput,
  Supplier,
  VersionInput,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { connections } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { projects } from "./workspace-schema";

type Identity = ProviderScope &
  Pick<ProviderConnection, "id" | "ownerId" | "supplier" | "version">;
type Credential = typeof connections.$inferSelect;

function vault(value: string | undefined) {
  const bytes = Buffer.from(value ?? "", "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== value)
    throw new WorkspaceError(409, "VAULT_UNAVAILABLE");
  return bytes;
}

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
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", vault(vaultKey), iv);
  cipher.setAAD(identity(row));
  const bytes = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return {
    sealed: Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString("base64"),
    masked: "••••" + key.slice(-4),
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
  const data = Buffer.from(row.sealed, "base64");
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      vault(vaultKey),
      data.subarray(0, 12),
    );
    decipher.setAAD(identity(row));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new WorkspaceError(409, "VAULT_UNAVAILABLE");
  }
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

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function metadata(url: string, headers: Record<string, string>) {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const result: unknown = await response.json();
    return object(result) ? result : null;
  } catch {
    return null;
  }
}

function listed(data: unknown, id: string) {
  if (!Array.isArray(data)) return null;
  const match: unknown = data.find((item) => object(item) && item.id === id);
  return object(match) ? match : null;
}

function withinRate(rate: unknown, maximum: number) {
  if (typeof rate !== "string" || !rate.trim()) return false;
  const perToken = Number(rate);
  return perToken >= 0 && perToken <= maximum / 1_000_000;
}

async function validateRouter(headers: Record<string, string>) {
  const base = "https://openrouter.ai/api/v1";
  const data = (await metadata(base + "/key", headers))?.data;
  if (
    !object(data) ||
    typeof data.label !== "string" ||
    (data.expires_at != null &&
      !(Date.parse(String(data.expires_at)) > Date.now()))
  )
    return null;
  const models = await metadata(base + "/models/user", headers);
  const price = listed(models?.data, routerModel)?.pricing;
  if (
    !object(price) ||
    !withinRate(price.prompt, routerMaxPrice.prompt) ||
    !withinRate(price.completion, routerMaxPrice.completion) ||
    (price.request !== undefined &&
      !withinRate(price.request, routerMaxPrice.request))
  )
    return null;
  return [routerModel];
}

async function validate(supplier: Supplier, key: string) {
  const bearer = { Authorization: "Bearer " + key };
  switch (supplier) {
    case "anthropic": {
      const model = "claude-haiku-4-5-20251001";
      const result = await metadata(
        "https://api.anthropic.com/v1/models/" + model,
        {
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        },
      );
      return result?.id === model ? [model] : null;
    }
    case "google": {
      const model = "gemini-3.1-flash-lite";
      const result = await metadata(
        "https://generativelanguage.googleapis.com/v1beta/models/" + model,
        {
          "x-goog-api-key": key,
        },
      );
      const methods = result?.supportedGenerationMethods;
      return result?.name === "models/" + model &&
        Array.isArray(methods) &&
        methods.includes("generateContent")
        ? [model]
        : null;
    }
    case "perplexity": {
      const model = "perplexity/sonar";
      const result = await metadata(
        "https://api.perplexity.ai/v1/models",
        bearer,
      );
      return listed(result?.data, model) ? [model] : null;
    }
    case "openrouter":
      return validateRouter(bearer);
    case "openai": {
      const models = ["gpt-5.4-nano-2026-03-17", "gpt-5.4-mini-2026-03-17"];
      const results = await Promise.all(
        models.map(async (model) => {
          const result = await metadata(
            "https://api.openai.com/v1/models/" + model,
            bearer,
          );
          return result?.id === model ? model : null;
        }),
      );
      const verified = results.filter((model) => model !== null);
      return verified.length ? verified : null;
    }
  }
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

  function rotate(id: string, { version, key }: RotateInput) {
    return manage("write", async (tx) => {
      const row = await current(tx, id, version, false);
      const next = { ownerId: actor.id, version: version + 1 };
      return save(tx, row, {
        ...next,
        ...seal({ ...row, ...next }, key, vaultKey),
      });
    });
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

  async function verify(id: string, { version }: VersionInput) {
    const row = await manage("read", (tx) => current(tx, id, version, true));
    const models = await validate(row.supplier, openCredential(row, vaultKey));
    const result = await manage("write", async (tx) => {
      const active = await current(tx, id, version, true);
      if (active.updatedAt.getTime() !== row.updatedAt.getTime())
        throw new WorkspaceError(409, "STALE_CONNECTION");
      return save(tx, active, {
        verifiedModels: models ?? [],
        status: models ? "verified" : "unverified",
      });
    });
    if (!models) throw new WorkspaceError(409, "VALIDATION_FAILED");
    return result;
  }

  return { list, add, rotate, revoke, verify };
}
