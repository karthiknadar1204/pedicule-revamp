import {
  can,
  type Activity,
  type Capability,
  type CurrentUser,
  type WorkspaceRole,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { auditEvents, projects, workspaces } from "./workspace-schema";

export type Tx = Parameters<Parameters<Database["db"]["transaction"]>[0]>[0];

export class WorkspaceError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 429,
    readonly code: string,
  ) {
    super(code);
  }
}

export function required<T>(item: T | null | undefined): T {
  if (!item) throw new WorkspaceError(404, "NOT_FOUND");
  return item;
}

export function authorize(role: WorkspaceRole, capability: Capability) {
  if (!can(role, capability)) throw new WorkspaceError(403, "FORBIDDEN");
}

export const workspaceFields = {
  id: workspaces.id,
  name: workspaces.name,
  role: sql<WorkspaceRole>`pedicule.role_for(${workspaces.id})`,
  personal: sql<boolean>`${workspaces.personalFor} is not null`,
};

export async function setScope(
  tx: Tx,
  actorId: string,
  workspaceId: string,
  projectId: string,
  grantId: string,
) {
  await tx.execute(sql`select set_config('pedicule.actor', ${actorId}, true),
    set_config('pedicule.workspace', ${workspaceId}, true),
    set_config('pedicule.project', ${projectId}, true),
    set_config('pedicule.grant', ${grantId}, true)`);
}

export function tenant(database: Database, actor: CurrentUser) {
  function directory<T>(action: (tx: Tx) => Promise<T>) {
    return database.db.transaction(async (tx) => {
      await setScope(tx, actor.id, "directory", "", "");
      return action(tx);
    });
  }

  function scoped<T>(
    workspaceId: string,
    projectId: string | null,
    mode: "read" | "write",
    action: (tx: Tx, role: WorkspaceRole) => Promise<T>,
  ) {
    return database.db.transaction(async (tx) => {
      await setScope(tx, actor.id, workspaceId, projectId ?? "portfolio", "");
      if (mode === "write") {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${workspaceId},0))`,
        );
      }
      const [entry] = await tx
        .select({ role: workspaceFields.role })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId));
      return action(tx, required(entry).role);
    });
  }

  function audit(
    tx: Tx,
    workspaceId: string,
    projectId: string | null,
    action: Activity["action"],
    subject: string,
  ) {
    return tx.insert(auditEvents).values({
      actorId: actor.id,
      actorName: actor.name,
      workspaceId,
      projectId,
      action,
      subject,
    });
  }

  return { actor, directory, scoped, audit };
}

export type Tenant = ReturnType<typeof tenant>;

export type ScheduledGrant = {
  workspaceId: string;
  projectId: string;
  grantId: string;
};

export function scheduledProject(database: Database, grant: ScheduledGrant) {
  return database.db.transaction(async (tx) => {
    const { workspaceId, projectId, grantId } = grant;
    await setScope(tx, "", workspaceId, projectId, grantId);
    const [project] = await tx
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(
        and(eq(projects.workspaceId, workspaceId), eq(projects.id, projectId)),
      );
    return project ?? null;
  });
}

export function monitoringAllowed(
  database: Database,
  grant: ScheduledGrant,
  hostname: string,
) {
  return database.db.transaction(async (tx) => {
    const { workspaceId, projectId, grantId } = grant;
    await setScope(tx, "", workspaceId, projectId, grantId);
    const { rows } = await tx.execute<{ allowed: boolean }>(
      sql`select pedicule.monitoring_allowed(${workspaceId},${projectId},${hostname}) as allowed`,
    );
    return rows[0]?.allowed === true;
  });
}
