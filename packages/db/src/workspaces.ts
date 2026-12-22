import {
  type ActivitySearch,
  type CurrentUser,
  type ProjectUpdate,
  type Workspace,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { searchActivity } from "./activity-search";
import { membershipService } from "./memberships";
import {
  authorize,
  required,
  tenant,
  workspaceFields,
  type Tx,
} from "./tenant";
import {
  auditEvents,
  projects,
  serviceGrants,
  workspaces,
} from "./workspace-schema";

function visibleProjects(
  tx: Tx,
  workspaceId: string,
  projectId: string | null,
) {
  return tx
    .select({
      id: projects.id,
      name: projects.name,
      scheduled: sql<boolean>`${serviceGrants.projectId} is not null`,
    })
    .from(projects)
    .leftJoin(
      serviceGrants,
      and(
        eq(serviceGrants.workspaceId, projects.workspaceId),
        eq(serviceGrants.projectId, projects.id),
      ),
    )
    .where(
      and(
        eq(projects.workspaceId, workspaceId),
        projectId ? eq(projects.id, projectId) : undefined,
      ),
    )
    .orderBy(projects.createdAt, projects.id);
}

export function workspaceService(database: Database, actor: CurrentUser) {
  const context = tenant(database, actor);
  const { directory, scoped, audit } = context;

  async function create(
    tx: Tx,
    name: string,
    personal: boolean,
  ): Promise<Workspace | null> {
    const [row] = await tx
      .insert(workspaces)
      .values({
        name,
        ownerId: actor.id,
        personalFor: personal ? actor.id : null,
      })
      .onConflictDoNothing({ target: workspaces.personalFor })
      .returning({ id: workspaces.id });
    if (!row) return null;
    await tx.execute(
      sql`select set_config('pedicule.workspace',${row.id},true)`,
    );
    await audit(tx, row.id, null, "workspace.created", name);
    return { id: row.id, name, personal, role: "owner" };
  }

  function listWorkspaces() {
    return directory(async (tx) => {
      const list = () =>
        tx
          .select(workspaceFields)
          .from(workspaces)
          .orderBy(
            desc(sql`coalesce(${workspaces.personalFor} = ${actor.id}, false)`),
            workspaces.createdAt,
            workspaces.id,
          );
      const entries = await list();
      if (entries.some((ws) => ws.personal && ws.role === "owner"))
        return entries;
      const created = await create(tx, "Personal", true);
      return created ? [created, ...entries] : list();
    });
  }

  function createWorkspace(name: string) {
    return directory(async (tx) => required(await create(tx, name, false)));
  }

  function listProjects(w: string) {
    return scoped(w, null, "read", async (tx, role) => {
      authorize(role, "reports.read");
      return visibleProjects(tx, w, null);
    });
  }

  function createProject(workspaceId: string, name: string) {
    return scoped(workspaceId, null, "write", async (tx, role) => {
      authorize(role, "projects.create");
      const [row] = await tx
        .insert(projects)
        .values({ workspaceId, name })
        .returning({ id: projects.id });
      const { id } = required(row);
      await audit(tx, workspaceId, id, "project.created", name);
      return { id, name, scheduled: false };
    });
  }

  function getProject(w: string, p: string) {
    return scoped(w, p, "read", async (tx, role) => {
      authorize(role, "reports.read");
      return required((await visibleProjects(tx, w, p))[0]);
    });
  }

  function updateProject(
    workspaceId: string,
    projectId: string,
    input: ProjectUpdate,
  ) {
    return scoped(workspaceId, projectId, "write", async (tx, role) => {
      const project = required(
        (await visibleProjects(tx, workspaceId, projectId))[0],
      );
      if ("name" in input) {
        authorize(role, "projects.edit");
        const [updated] = await tx
          .update(projects)
          .set({ name: input.name })
          .where(
            and(
              eq(projects.workspaceId, workspaceId),
              eq(projects.id, projectId),
            ),
          )
          .returning({ name: projects.name });
        await audit(
          tx,
          workspaceId,
          projectId,
          "project.renamed",
          required(updated).name,
        );
        return { ...project, name: input.name };
      }
      authorize(role, "schedules.manage");
      if (input.scheduled === project.scheduled) return project;
      if (input.scheduled) {
        await tx.insert(serviceGrants).values({ workspaceId, projectId });
      } else {
        await tx
          .delete(serviceGrants)
          .where(
            and(
              eq(serviceGrants.workspaceId, workspaceId),
              eq(serviceGrants.projectId, projectId),
            ),
          );
      }
      await audit(
        tx,
        workspaceId,
        projectId,
        input.scheduled ? "schedule.enabled" : "schedule.disabled",
        project.name,
      );
      return { ...project, scheduled: input.scheduled };
    });
  }

  function activity(w: string) {
    return scoped(w, null, "read", async (tx, role) => {
      authorize(role, "activity.read");
      const { id, action, actorName, subject, projectId, createdAt } =
        auditEvents;
      const rows = await tx
        .select({ id, action, actorName, subject, projectId, createdAt })
        .from(auditEvents)
        .where(eq(auditEvents.workspaceId, w))
        .orderBy(desc(createdAt), desc(id))
        .limit(100);
      return rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      }));
    });
  }

  return {
    listWorkspaces,
    createWorkspace,
    listProjects,
    createProject,
    getProject,
    updateProject,
    activity,
    searchActivity(w: string, filters: ActivitySearch) {
      return scoped(w, null, "read", async (tx, role) => {
        authorize(role, "activity.read");
        return searchActivity(tx, w, filters);
      });
    },
    ...membershipService(context),
  };
}
