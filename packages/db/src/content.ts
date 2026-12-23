import {
  connectedRepository,
  type ConnectedRepository,
  type CurrentUser,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { contentConnections as connections } from "./content-schema";
import type { Database } from "./index";
import { tasks } from "./task-schema";
import { authorize, required, tenant, type Tx, WorkspaceError } from "./tenant";
import { projects } from "./workspace-schema";

type ContentState = {
  repository: ConnectedRepository | null;
  launch: "idle" | "queued" | "running" | "completed" | "failed" | "cancelled";
};

export function contentService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped } = tenant(database, actor);
  const scope = and(
    eq(connections.workspaceId, workspaceId),
    eq(connections.projectId, projectId),
  );

  async function state(tx: Tx): Promise<ContentState> {
    const [row] = await tx
      .select({
        repository: connections.repository,
        status: tasks.status,
        eligible: sql<boolean>`case when ${tasks.status}='completed'
          then pedicule.launch_ready(${workspaceId},${projectId}) else true end`,
      })
      .from(projects)
      .leftJoin(connections, scope)
      .leftJoin(
        tasks,
        and(
          eq(tasks.id, connections.launchId),
          eq(tasks.workspaceId, workspaceId),
          eq(tasks.projectId, projectId),
          eq(tasks.kind, "content_launch"),
        ),
      )
      .where(
        and(eq(projects.workspaceId, workspaceId), eq(projects.id, projectId)),
      );
    const { repository, status, eligible } = required(row);
    return {
      repository,
      launch: !eligible
        ? "cancelled"
        : status === "review"
          ? "failed"
          : (status ?? "idle"),
    };
  }

  function get() {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      return state(tx);
    });
  }

  function manage(
    expected: ConnectedRepository | null,
    action: (tx: Tx) => Promise<void>,
  ) {
    return scoped(workspaceId, projectId, "write", async (tx, role) => {
      authorize(role, "connections.manage");
      const [row] = await tx
        .select({
          matches: sql<boolean>`${connections.repository} = ${JSON.stringify(expected)}::jsonb`,
        })
        .from(connections)
        .where(scope)
        .for("update");
      if (row ? !row.matches : expected !== null)
        throw new WorkspaceError(409, "GITHUB_CHANGED");
      await action(tx);
      return state(tx);
    });
  }

  function connect(
    input: ConnectedRepository,
    expected: ConnectedRepository | null,
  ) {
    return manage(expected, async (tx) => {
      const repository = connectedRepository.parse(input);
      if (repository.report.status === "unrelated")
        throw new WorkspaceError(409, "REPOSITORY_UNRELATED");
      const result =
        await tx.execute(sql`insert into content_connections (workspace_id,project_id,repository)
        select workspace_id,project_id,${JSON.stringify(repository)}::jsonb from site_profiles
          where workspace_id=${workspaceId} and project_id=${projectId}
        on conflict (workspace_id,project_id) do update set repository=excluded.repository
        returning project_id`);
      required(result.rows[0]);
    });
  }

  function disconnect(expected: ConnectedRepository | null) {
    return manage(expected, async (tx) => {
      await tx.delete(connections).where(scope);
    });
  }

  function activate(expected: ConnectedRepository) {
    return manage(expected, async (tx) => {
      const { rows } = await tx.execute<{ queued: boolean }>(
        sql`select pedicule.queue_launch(${workspaceId},${projectId}) as queued`,
      );
      if (!rows[0]?.queued) throw new WorkspaceError(409, "CONTENT_NOT_READY");
    });
  }

  return { get, connect, disconnect, activate };
}

export async function invalidateGithub(
  database: Database,
  installationId: number,
  repositoryIds: number[] | null,
) {
  const { rows } = await database.db.execute<{ removed: number }>(
    sql`select pedicule.invalidate_github(${installationId},${sql.param(repositoryIds)}::bigint[]) as removed`,
  );
  return required(rows[0]).removed;
}
