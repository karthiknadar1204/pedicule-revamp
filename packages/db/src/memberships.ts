import { createHash, randomBytes } from "node:crypto";
import type { InvitationInput, Member, MemberAccess } from "@repo/contracts";
import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { user } from "./auth-schema";
import {
  authorize,
  required,
  workspaceFields,
  WorkspaceError,
  type Tenant,
  type Tx,
} from "./tenant";
import {
  invitations,
  invitationProjects,
  memberships,
  projectAccess,
  projects,
  workspaces,
} from "./workspace-schema";

const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const memberKey = (w: string, id: string) =>
  and(eq(memberships.workspaceId, w), eq(memberships.userId, id));

async function checkProjects(tx: Tx, w: string, ids: string[]) {
  const selected = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.workspaceId, w), inArray(projects.id, ids)));
  if (!ids.length || selected.length !== ids.length)
    throw new WorkspaceError(404, "NOT_FOUND");
}

export function membershipService({ actor, directory, scoped, audit }: Tenant) {
  function manage<T>(
    w: string,
    mode: "read" | "write",
    action: (tx: Tx) => Promise<T>,
  ) {
    return scoped(w, null, mode, async (tx, role) => {
      authorize(role, "members.manage");
      return action(tx);
    });
  }

  async function member(tx: Tx, w: string, id: string) {
    if (id === actor.id) throw new WorkspaceError(409, "OWNER_REQUIRED");
    const [row] = await tx
      .select({ email: user.email })
      .from(memberships)
      .innerJoin(user, eq(memberships.userId, user.id))
      .where(memberKey(w, id));
    return required(row);
  }

  function listMembers(w: string): Promise<Member[]> {
    return manage(w, "read", async (tx) => {
      const rows = await tx
        .select({
          userId: user.id,
          name: user.name,
          email: user.email,
          role: memberships.role,
          projectIds: sql<
            string[]
          >`json_agg(${projectAccess.projectId} order by ${projectAccess.projectId})`,
        })
        .from(memberships)
        .innerJoin(user, eq(user.id, memberships.userId))
        .innerJoin(
          projectAccess,
          and(
            eq(projectAccess.workspaceId, memberships.workspaceId),
            eq(projectAccess.userId, memberships.userId),
          ),
        )
        .where(eq(memberships.workspaceId, w))
        .groupBy(user.id, memberships.role)
        .orderBy(user.name);
      return [
        {
          userId: actor.id,
          name: actor.name,
          email: actor.email,
          role: "owner",
          projectIds: [],
        },
        ...rows,
      ];
    });
  }

  function updateMember(
    workspaceId: string,
    userId: string,
    access: MemberAccess,
  ) {
    return manage(workspaceId, "write", async (tx) => {
      const { email } = await member(tx, workspaceId, userId);
      await checkProjects(tx, workspaceId, access.projectIds);
      await tx
        .update(memberships)
        .set({ role: access.role })
        .where(memberKey(workspaceId, userId));
      await tx
        .delete(projectAccess)
        .where(
          and(
            eq(projectAccess.workspaceId, workspaceId),
            eq(projectAccess.userId, userId),
          ),
        );
      await tx
        .insert(projectAccess)
        .values(
          access.projectIds.map((projectId) => ({
            workspaceId,
            userId,
            projectId,
          })),
        );
      await audit(tx, workspaceId, null, "member.updated", email);
      return { ok: true };
    });
  }

  function removeMember(w: string, id: string) {
    return manage(w, "write", async (tx) => {
      const { email } = await member(tx, w, id);
      await tx.delete(memberships).where(memberKey(w, id));
      await audit(tx, w, null, "member.removed", email);
      return { ok: true };
    });
  }

  function transfer(w: string, id: string) {
    return manage(w, "write", async (tx) => {
      const [workspace] = await tx
        .select({ personal: workspaceFields.personal })
        .from(workspaces)
        .where(eq(workspaces.id, w));
      if (required(workspace).personal)
        throw new WorkspaceError(409, "PERSONAL_WORKSPACE");
      const { email } = await member(tx, w, id);
      await tx
        .insert(memberships)
        .values({ workspaceId: w, userId: actor.id, role: "admin" });
      await tx.execute(sql`insert into project_access (workspace_id,user_id,project_id)
        select workspace_id, ${actor.id}, id from projects where workspace_id=${w}`);
      await tx.delete(memberships).where(memberKey(w, id));
      await audit(tx, w, null, "ownership.transferred", email);
      const [updated] = await tx
        .update(workspaces)
        .set({ ownerId: id })
        .where(and(eq(workspaces.id, w), eq(workspaces.ownerId, actor.id)))
        .returning({ id: workspaces.id });
      required(updated);
      return { ok: true };
    });
  }

  function listInvitations(w: string) {
    return manage(w, "read", async (tx) => {
      const { id, workspaceId, email, role, expiresAt } = invitations;
      const rows = await tx
        .select({
          id,
          email,
          role,
          expiresAt,
          projectIds: sql<
            string[]
          >`json_agg(${invitationProjects.projectId} order by ${invitationProjects.projectId})`,
        })
        .from(invitations)
        .innerJoin(
          invitationProjects,
          and(
            eq(invitationProjects.invitationId, id),
            eq(invitationProjects.workspaceId, workspaceId),
          ),
        )
        .where(and(eq(workspaceId, w), gt(expiresAt, sql`now()`)))
        .groupBy(workspaceId, id)
        .orderBy(expiresAt);
      return rows.map((row) => ({
        ...row,
        expiresAt: row.expiresAt.toISOString(),
      }));
    });
  }

  function invite(workspaceId: string, input: InvitationInput) {
    return manage(workspaceId, "write", async (tx) => {
      const { email, role, projectIds } = input;
      await checkProjects(tx, workspaceId, projectIds);
      const [existing] = await tx
        .select({ id: user.id })
        .from(memberships)
        .innerJoin(user, eq(user.id, memberships.userId))
        .where(
          and(eq(memberships.workspaceId, workspaceId), eq(user.email, email)),
        );
      if (existing || actor.email.toLowerCase() === email)
        throw new WorkspaceError(409, "ALREADY_MEMBER");
      await tx
        .delete(invitations)
        .where(
          and(
            eq(invitations.workspaceId, workspaceId),
            eq(invitations.email, email),
            lte(invitations.expiresAt, sql`now()`),
          ),
        );
      const token = randomBytes(32).toString("base64url");
      const [created] = await tx
        .insert(invitations)
        .values({ workspaceId, email, role, tokenHash: digest(token) })
        .onConflictDoNothing()
        .returning({ id: invitations.id });
      if (!created) throw new WorkspaceError(409, "INVITATION_PENDING");
      await tx
        .insert(invitationProjects)
        .values(
          projectIds.map((projectId) => ({
            workspaceId,
            projectId,
            invitationId: created.id,
          })),
        );
      await audit(tx, workspaceId, null, "invitation.created", email);
      return { token };
    });
  }

  function revokeInvitation(w: string, id: string) {
    return manage(w, "write", async (tx) => {
      const [removed] = await tx
        .delete(invitations)
        .where(and(eq(invitations.workspaceId, w), eq(invitations.id, id)))
        .returning({ email: invitations.email });
      await audit(tx, w, null, "invitation.revoked", required(removed).email);
      return { ok: true };
    });
  }

  function accept(token: string) {
    return directory(async (tx) => {
      const [row] = await tx.execute<{ id: string | null }>(
        sql`select pedicule.accept_invitation(${digest(token)}) as id`,
      );
      const id = required(row?.id);
      await tx.execute(sql`select set_config('pedicule.workspace',${id},true)`);
      const [workspace] = await tx
        .select(workspaceFields)
        .from(workspaces)
        .where(eq(workspaces.id, id));
      await audit(tx, id, null, "invitation.accepted", actor.email);
      return required(workspace);
    });
  }
  return {
    listMembers,
    updateMember,
    removeMember,
    transfer,
    listInvitations,
    invite,
    revokeInvitation,
    accept,
  };
}
