import type { CurrentUser, SummaryInput, Task } from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { tasks } from "./task-schema";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { projects } from "./workspace-schema";

function view(row: typeof tasks.$inferSelect): Task {
  const {
    id,
    workspaceId,
    projectId,
    period,
    status,
    attempts,
    lastError,
    result,
    createdAt,
    finishedAt,
  } = row;
  return {
    id,
    workspaceId,
    projectId,
    period,
    status,
    attempts,
    lastError,
    result,
    createdAt: createdAt.toISOString(),
    finishedAt: finishedAt?.toISOString() ?? null,
  };
}

export function taskService(database: Database, actor: CurrentUser) {
  const { scoped, directory } = tenant(database, actor);

  function project<T>(
    w: string,
    p: string,
    mode: "read" | "write",
    action: (tx: Tx) => Promise<T>,
  ) {
    return scoped(w, p, mode, async (tx, role) => {
      authorize(role, "reports.read");
      const [row] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.workspaceId, w), eq(projects.id, p)));
      required(row);
      return action(tx);
    });
  }

  function submit(workspaceId: string, projectId: string, input: SummaryInput) {
    return project(workspaceId, projectId, "write", async (tx) => {
      await tx.execute(sql`insert into tasks
        (workspace_id,project_id,requester_id,request_key,period)
        values (${workspaceId},${projectId},${actor.id},${input.requestKey},${input.period})
        on conflict (requester_id,request_key) do nothing`);
      const [existing] = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.kind, "summary"),
            eq(tasks.requesterId, actor.id),
            eq(tasks.requestKey, input.requestKey),
            eq(tasks.workspaceId, workspaceId),
            eq(tasks.projectId, projectId),
            eq(tasks.period, input.period),
          ),
        );
      if (!existing) throw new WorkspaceError(409, "REQUEST_KEY_CONFLICT");
      return view(existing);
    });
  }

  function latest(w: string, p: string) {
    return project(w, p, "read", async (tx) => {
      const [row] = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.kind, "summary"),
            eq(tasks.requesterId, actor.id),
            eq(tasks.workspaceId, w),
            eq(tasks.projectId, p),
          ),
        )
        .orderBy(desc(tasks.createdAt), desc(tasks.id))
        .limit(1);
      return row ? view(row) : null;
    });
  }

  async function byId(id: string, mode: "read" | "write") {
    const location = await directory(async (tx) => {
      const { rows } = await tx.execute<{
        workspace_id: string;
        project_id: string;
      }>(sql`select * from pedicule.task_scope(${id})`);
      return required(rows[0]);
    });
    return project(
      location.workspace_id,
      location.project_id,
      mode,
      async (tx) => {
        if (mode === "write")
          await tx.execute(sql`select pedicule.cancel_task(${id})`);
        const [row] = await tx
          .select()
          .from(tasks)
          .where(
            and(
              eq(tasks.id, id),
              eq(tasks.kind, "summary"),
              eq(tasks.requesterId, actor.id),
            ),
          );
        return view(required(row));
      },
    );
  }

  return {
    submit,
    latest,
    get: (id: string) => byId(id, "read"),
    cancel: (id: string) => byId(id, "write"),
  };
}
