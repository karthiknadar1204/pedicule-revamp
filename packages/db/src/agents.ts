import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import type { CurrentUser, CheckInput } from "@repo/contracts";
import type { Database } from "./index";
import {
  agentGrants as grants,
  agentActivity as events,
  agentApprovals as approvals,
  agentClients as clients,
  agentRequests as requests,
} from "./agent-schema";
import { user } from "./auth-schema";
import { projects } from "./workspace-schema";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const active = and(isNull(grants.revokedAt), gt(grants.expiresAt, sql`now()`));
type Project = { workspaceId: string; projectId: string };
type Selection = Project & { scopes: string[] };
type Grant = typeof grants.$inferSelect;

export function agentStore(database: Database) {
  const { db } = database;
  async function owned<T>(
    actor: CurrentUser,
    { workspaceId, projectId }: Project,
    mode: "read" | "write",
    fn: (tx: Tx) => Promise<T>,
  ) {
    return tenant(database, actor).scoped(
      workspaceId,
      projectId,
      mode,
      async (tx, role) => {
        authorize(role, "agents.manage");
        const [project] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.workspaceId, workspaceId),
              eq(projects.id, projectId),
            ),
          );
        required(project);
        return fn(tx);
      },
    );
  }
  function projectGrants({ workspaceId, projectId }: Project) {
    return and(
      eq(grants.workspaceId, workspaceId),
      eq(grants.projectId, projectId),
    );
  }
  async function register(name: string, redirects: string[]) {
    const [client] = await db
      .insert(clients)
      .values({ name, redirects })
      .returning();
    return required(client);
  }
  async function client(id: string) {
    return (await db.select().from(clients).where(eq(clients.id, id)))[0];
  }
  async function request(
    info: Omit<typeof requests.$inferInsert, "id" | "expiresAt">,
  ) {
    await db.delete(requests).where(lt(requests.expiresAt, sql`now()`));
    const [row] = await db
      .insert(requests)
      .values({ ...info, expiresAt: new Date(Date.now() + 600_000) })
      .returning();
    return required(row).id;
  }
  const pending = (id: string) =>
    and(eq(requests.id, id), gt(requests.expiresAt, sql`now()`));
  async function consent(id: string) {
    const [entry] = await db
      .select({ request: requests, clientName: clients.name })
      .from(requests)
      .innerJoin(clients, eq(clients.id, requests.clientId))
      .where(pending(id));
    return entry;
  }
  async function decide(
    actor: CurrentUser,
    id: string,
    selection: Selection | null,
  ) {
    async function finish(tx: Tx) {
      const [entry] = await tx.delete(requests).where(pending(id)).returning();
      const { clientId, resource, redirectUri, challenge, state, scopes } =
        required(entry);
      const target = new URL(redirectUri);
      if (state) target.searchParams.set("state", state);
      if (!selection) target.searchParams.set("error", "access_denied");
      else {
        if (
          !selection.scopes.includes("read") ||
          !selection.scopes.every((s) => scopes.includes(s))
        )
          throw new WorkspaceError(400, "INVALID_SCOPE");
        const code = randomBytes(32).toString("base64url");
        await tx
          .insert(grants)
          .values({
            ...selection,
            clientId,
            resource,
            redirectUri,
            challenge,
            ownerId: actor.id,
            code: digest(code),
            expiresAt: new Date(Date.now() + 30 * 86400_000),
          });
        target.searchParams.set("code", code);
      }
      return { redirect: target.href };
    }
    return selection
      ? owned(actor, selection, "write", finish)
      : db.transaction(finish);
  }
  async function exchange(
    kind: "code" | "refresh",
    secret: string,
    clientId: string,
    resource: string | undefined,
  ) {
    const [row] = await db
      .select()
      .from(grants)
      .where(
        and(
          eq(grants[kind], digest(secret)),
          eq(grants.clientId, clientId),
          active,
          resource ? eq(grants.resource, resource) : undefined,
          kind === "code"
            ? gt(grants.createdAt, sql`now()-interval '2 minutes'`)
            : undefined,
        ),
      );
    return row;
  }
  async function rotate(
    row: Grant,
    kind: "code" | "refresh",
    access: string,
    refresh: string,
    scopes: string[],
    until: Date,
  ) {
    const [saved] = await db
      .update(grants)
      .set({
        code: null,
        access: digest(access),
        refresh: digest(refresh),
        scopes,
        accessExpiresAt: until,
      })
      .where(
        and(
          eq(grants.id, row.id),
          active,
          eq(grants[kind], required(row[kind])),
        ),
      )
      .returning({ id: grants.id });
    return !!saved;
  }
  async function authenticate(token: string, resource: string) {
    const [row] = await db
      .select({
        id: grants.id,
        workspaceId: grants.workspaceId,
        projectId: grants.projectId,
        scopes: grants.scopes,
        actor: { id: user.id, name: user.name, email: user.email },
      })
      .from(grants)
      .innerJoin(user, eq(user.id, grants.ownerId))
      .where(
        and(
          active,
          eq(grants.access, digest(token)),
          eq(grants.resource, resource),
          gt(grants.accessExpiresAt, sql`now()`),
          eq(user.emailVerified, true),
        ),
      );
    if (!row) return null;
    return owned(row.actor, row, "read", async () => row);
  }
  async function revokeToken(token: string) {
    const hash = digest(token);
    await db
      .update(grants)
      .set({ revokedAt: new Date() })
      .where(
        and(active, or(eq(grants.access, hash), eq(grants.refresh, hash))),
      );
  }
  async function record(grantId: string, operation: string, status: number) {
    await db.execute(sql`with touched as (update agent_grants set last_used_at=now() where id=${grantId} returning id)
  insert into agent_activity(grant_id,operation,status) select id,${operation},${status} from touched`);
  }
  const joinClient = eq(grants.clientId, clients.id);
  async function settings(actor: CurrentUser, scope: Project) {
    return owned(actor, scope, "read", async (tx) => {
      const entries = await tx
        .select({
          id: grants.id,
          clientName: clients.name,
          scopes: grants.scopes,
          resource: grants.resource,
          createdAt: grants.createdAt,
          expiresAt: grants.expiresAt,
          lastUsedAt: grants.lastUsedAt,
          revokedAt: grants.revokedAt,
        })
        .from(grants)
        .innerJoin(clients, joinClient)
        .where(and(projectGrants(scope), isNull(grants.code)))
        .orderBy(desc(grants.createdAt));
      const activity = await tx
        .select({
          clientName: clients.name,
          operation: events.operation,
          status: events.status,
          createdAt: events.createdAt,
        })
        .from(events)
        .innerJoin(grants, eq(events.grantId, grants.id))
        .innerJoin(clients, joinClient)
        .where(projectGrants(scope))
        .orderBy(desc(events.createdAt))
        .limit(30);
      return { grants: entries, activity };
    });
  }
  async function revoke(actor: CurrentUser, scope: Project, id: string) {
    return owned(actor, scope, "write", async (tx) => {
      const [row] = await tx
        .update(grants)
        .set({ revokedAt: new Date() })
        .where(
          and(
            projectGrants(scope),
            eq(grants.id, id),
            isNull(grants.revokedAt),
          ),
        )
        .returning({ id: grants.id });
      required(row);
      return { ok: true };
    });
  }
  async function approval(grantId: string, input: CheckInput, expiresAt: Date) {
    await db
      .insert(approvals)
      .values({ grantId, input, quoteId: input.quoteId, expiresAt })
      .onConflictDoNothing();
    const [row] = await db
      .select()
      .from(approvals)
      .where(
        and(
          eq(approvals.grantId, grantId),
          eq(approvals.quoteId, input.quoteId),
        ),
      );
    if (!row || !isDeepStrictEqual(row.input, input))
      throw new WorkspaceError(409, "REQUEST_CONFLICT");
    if (row.decision === "deny")
      throw new WorkspaceError(403, "APPROVAL_DENIED");
    if (row.decision === "allow") return null;
    if (row.expiresAt <= new Date())
      throw new WorkspaceError(409, "QUOTE_EXPIRED");
    return row.id;
  }
  async function pendingCheck(actor: CurrentUser, id: string) {
    const [row] = await db
      .select({
        id: approvals.id,
        input: approvals.input,
        clientName: clients.name,
        workspaceId: grants.workspaceId,
        projectId: grants.projectId,
      })
      .from(approvals)
      .innerJoin(grants, eq(grants.id, approvals.grantId))
      .innerJoin(clients, joinClient)
      .where(
        and(
          active,
          eq(grants.ownerId, actor.id),
          eq(approvals.id, id),
          gt(approvals.expiresAt, sql`now()`),
          isNull(approvals.decision),
        ),
      );
    return required(row);
  }
  async function decideCheck(actor: CurrentUser, id: string, allow: boolean) {
    const row = await pendingCheck(actor, id);
    return owned(actor, row, "write", async (tx) => {
      const [saved] = await tx
        .update(approvals)
        .set({ decision: allow ? "allow" : "deny" })
        .where(
          and(
            eq(approvals.id, row.id),
            isNull(approvals.decision),
            gt(approvals.expiresAt, sql`now()`),
          ),
        )
        .returning({ id: approvals.id });
      required(saved);
      return { done: true };
    });
  }
  return {
    register,
    client,
    request,
    consent,
    decide,
    exchange,
    rotate,
    authenticate,
    revokeToken,
    settings,
    record,
    revoke,
    approval,
    pendingCheck,
    decideCheck,
  };
}
