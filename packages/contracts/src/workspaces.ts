import { z } from "zod/mini";

export const resourceId = z.uuid();
export const memberId = z.string().check(z.regex(/^[a-zA-Z0-9_-]{1,128}$/));
const name = z.string().check(z.trim(), z.minLength(1), z.maxLength(80));
const email = z
  .string()
  .check(z.trim(), z.toLowerCase(), z.maxLength(254), z.email());
const memberRoles = ["admin", "editor", "viewer"] as const;
export const workspaceRole = z.enum(["owner", ...memberRoles]);
export const memberRole = z.enum(memberRoles);
export type WorkspaceRole = z.infer<typeof workspaceRole>;
export type MemberRole = z.infer<typeof memberRole>;

export const namedResource = z.strictObject({ name });
export const projectUpdate = z.union([
  namedResource,
  z.strictObject({ scheduled: z.boolean() }),
]);
const accessFields = {
  role: memberRole,
  projectIds: z.array(resourceId).check(
    z.minLength(1),
    z.maxLength(500),
    z.refine((ids) => new Set(ids).size === ids.length),
  ),
};
export const memberAccess = z.strictObject(accessFields);
export const invitationInput = z.strictObject({ email, ...accessFields });
export const transferInput = z.strictObject({ userId: memberId });
export const acceptInput = z.strictObject({
  token: z.string().check(z.regex(/^[a-zA-Z0-9_-]{43}$/)),
});
export type MemberAccess = z.infer<typeof memberAccess>;
export type InvitationInput = z.infer<typeof invitationInput>;
export type ProjectUpdate = z.infer<typeof projectUpdate>;

export const workspace = z.object({
  id: resourceId,
  name,
  role: workspaceRole,
  personal: z.boolean(),
});
export const project = z.object({
  id: resourceId,
  name,
  scheduled: z.boolean(),
});
export const member = z.object({
  userId: memberId,
  name: z.string(),
  email: z.string(),
  role: workspaceRole,
  projectIds: z.array(resourceId),
});
export const invitation = z.object({
  id: resourceId,
  email,
  ...accessFields,
  expiresAt: z.string(),
});
export const activity = z.object({
  id: resourceId,
  actorName: z.string(),
  action: z.enum([
    "workspace.created",
    "site.key_issued",
    "site.key_rotated",
    "site.key_revoked",
    "site.logs_imported",
    "insight.review",
    "action.update",
    "content.update",
    "project.created",
    "project.renamed",
    "schedule.enabled",
    "schedule.disabled",
    "invitation.created",
    "invitation.revoked",
    "invitation.accepted",
    "member.updated",
    "member.removed",
    "ownership.transferred",
  ]),
  projectId: z.nullable(resourceId),
  subject: z.string(),
  createdAt: z.string(),
});
export const workspaces = z.array(workspace);
export const projects = z.array(project);
export const members = z.array(member);
export const invitations = z.array(invitation);
export const activities = z.array(activity);
export type Workspace = z.infer<typeof workspace>;
export type Project = z.infer<typeof project>;
export type Member = z.infer<typeof member>;
export type Invitation = z.infer<typeof invitation>;
export type Activity = z.infer<typeof activity>;

const viewer = ["reports.read"] as const;
const editor = [
  ...viewer,
  "projects.edit",
  "prompts.manage",
  "actions.manage",
] as const;
const admin = [...editor, "sites.manage", "connections.manage"] as const;
const owner = [
  ...admin,
  "projects.create",
  "members.manage",
  "spend",
  "exports.sensitive",
  "agents.manage",
  "schedules.manage",
  "reports.rebuild",
  "activity.read",
] as const;
const permissions = { owner, admin, editor, viewer };
export type Capability = (typeof owner)[number];
export function can(role: WorkspaceRole, capability: Capability) {
  const allowed: readonly Capability[] = permissions[role];
  return allowed.includes(capability);
}
