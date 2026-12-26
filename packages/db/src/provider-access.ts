import type { CurrentUser, WorkspaceRole } from "@repo/contracts";
import { and, eq } from "drizzle-orm";
import type { Database } from "./index";
import { projects } from "./workspace-schema";
import { authorize, required, tenant, type Tx } from "./tenant";

export function spendingAccess(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped } = tenant(database, actor);
  return function access<T>(
    mode: "reports.read" | "spend.read" | "spend.write",
    action: (tx: Tx, role: WorkspaceRole) => Promise<T>,
  ) {
    return scoped(
      workspaceId,
      projectId,
      mode === "spend.write" ? "write" : "read",
      async (tx, role) => {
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
        authorize(role, mode === "reports.read" ? "reports.read" : "spend");
        return action(tx, role);
      },
    );
  };
}
