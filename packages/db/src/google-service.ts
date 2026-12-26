import { randomUUID } from "node:crypto";
import {
  can,
  searchSetupScopes,
  type CurrentUser,
  type GoogleGrant,
  type GoogleLink,
  type GoogleFailure,
  type GoogleTokens,
  type GoogleProperty,
  type GoogleRefresh,
  type GoogleStatus,
  type GoogleService,
} from "@repo/contracts";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Database } from "./index";
import {
  googleGrants as grants,
  propertyLinks as links,
  syncCursors as cursors,
} from "./google-schema";
import { credentials, saveTokens } from "./google-vault";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { projects } from "./workspace-schema";

export async function readGoogleLinks(
  tx: Tx,
  workspaceId: string,
  projectId: string,
): Promise<GoogleLink[]> {
  const rows = await tx
    .select({
      id: links.id,
      grantId: links.grantId,
      property: links.property,
      status: cursors.status,
      error: cursors.error,
      lastSyncedAt: links.syncedAt,
      from: links.from,
      to: links.to,
      limited: links.limited,
      blocked: sql<GoogleFailure | null>`pedicule.google_connection_error(${links.id})`,
    })
    .from(links)
    .innerJoin(cursors, eq(cursors.linkId, links.id))
    .where(
      and(
        eq(links.workspaceId, workspaceId),
        eq(links.projectId, projectId),
        isNull(links.unlinkedAt),
      ),
    )
    .orderBy(links.service);
  return rows.map(({ blocked, lastSyncedAt, ...row }) => ({
    ...row,
    lastSyncedAt: lastSyncedAt?.toISOString() ?? null,
    status: blocked ? "failed" : row.status,
    error: blocked ?? row.error,
  }));
}

async function ownerGrants(
  tx: Tx,
  workspaceId: string,
  actorId: string,
): Promise<GoogleGrant[]> {
  const rows = await tx
    .select({
      id: grants.id,
      email: grants.email,
      services: grants.services,
      reconnect: grants.reconnect,
      setupAccess: sql<boolean>`${grants.scopes} @> ${JSON.stringify(searchSetupScopes)}::jsonb`,
      canRevoke: sql<boolean>`not pedicule.google_shared(${grants.id}) and not pedicule.google_revoking(${grants.subject})`,
      linkId: links.id,
      projectName: projects.name,
      service: links.service,
    })
    .from(grants)
    .leftJoin(
      links,
      and(eq(links.grantId, grants.id), isNull(links.unlinkedAt)),
    )
    .leftJoin(
      projects,
      and(
        eq(projects.workspaceId, links.workspaceId),
        eq(projects.id, links.projectId),
      ),
    )
    .where(
      and(
        eq(grants.workspaceId, workspaceId),
        eq(grants.ownerId, actorId),
        isNotNull(grants.sealed),
      ),
    )
    .orderBy(grants.id, projects.name, links.service);
  const result = new Map<string, GoogleGrant>();
  for (const { linkId, projectName, service, ...grant } of rows) {
    const current: GoogleGrant = result.get(grant.id) ?? {
      ...grant,
      affected: [],
    };
    if (linkId && projectName && service)
      current.affected.push({ linkId, projectName, service });
    result.set(grant.id, current);
  }
  return Array.from(result.values());
}

async function lockSubject(tx: Tx, subject: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${subject},17))`,
  );
  const result = await tx.execute<{ busy: boolean }>(
    sql`select pedicule.google_revoking(${subject}) as busy`,
  );
  if (result.rows[0]?.busy)
    throw new WorkspaceError(409, "GOOGLE_GRANT_SHARED");
}

export function googleService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
  vaultKey: string | undefined,
) {
  const { scoped } = tenant(database, actor);

  async function checkProject(tx: Tx) {
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(eq(projects.workspaceId, workspaceId), eq(projects.id, projectId)),
      );
    required(project);
  }

  function manage<T>(mode: "read" | "write", fn: (tx: Tx) => Promise<T>) {
    return scoped(workspaceId, null, mode, async (tx, role) => {
      authorize(role, "connections.manage");
      await checkProject(tx);
      return fn(tx);
    });
  }

  function status(): Promise<Omit<GoogleStatus, "configured" | "siteUrl">> {
    return scoped(workspaceId, null, "read", async (tx, role) => {
      await checkProject(tx);
      return {
        grants: can(role, "connections.manage")
          ? await ownerGrants(tx, workspaceId, actor.id)
          : [],
        links: await readGoogleLinks(tx, workspaceId, projectId),
      };
    });
  }
  const ownGrant = (id: string) =>
    and(
      eq(grants.id, id),
      eq(grants.workspaceId, workspaceId),
      eq(grants.ownerId, actor.id),
      isNotNull(grants.sealed),
    );
  async function active(tx: Tx, id: string) {
    const [grant] = await tx.select().from(grants).where(ownGrant(id));
    if (grant?.reconnect || grant?.revokingAt)
      throw new WorkspaceError(409, "GOOGLE_RECONNECT");
    return required(grant);
  }

  function connect(tokens: GoogleTokens, requested: GoogleService[]) {
    return manage("write", async (tx) => {
      const { subject, email, scopes } = tokens;
      await lockSubject(tx, subject);
      const [prior] = await tx
        .select()
        .from(grants)
        .where(
          and(
            eq(grants.workspaceId, workspaceId),
            eq(grants.ownerId, actor.id),
            eq(grants.subject, subject),
          ),
        )
        .for("update");
      const services = tokens.services.filter(
        (service) =>
          requested.includes(service) ||
          (prior?.sealed && prior.services.includes(service)),
      );
      if (!services.length) throw new WorkspaceError(409, "GOOGLE_RECONNECT");
      const grant = {
        id: prior?.id ?? randomUUID(),
        workspaceId,
        ownerId: actor.id,
        subject,
        email,
        services,
        scopes,
        revision: (prior?.revision ?? 0) + 1,
        reconnect: false,
        revokingAt: null,
      };
      const previous =
        !tokens.refreshToken && prior?.sealed
          ? credentials(prior, vaultKey).refreshToken
          : null;
      const fields = {
        ...grant,
        ...saveTokens(grant, tokens, previous, vaultKey),
      };
      if (prior)
        await tx.update(grants).set(fields).where(eq(grants.id, prior.id));
      else await tx.insert(grants).values(fields);
      return grant.id;
    });
  }

  function credential(grantId: string) {
    return manage("read", async (tx) =>
      credentials(await active(tx, grantId), vaultKey),
    );
  }
  function refresh(grantId: string, tokens: GoogleRefresh) {
    return manage("write", async (tx) => {
      const grant = await active(tx, grantId);
      const secret = saveTokens(
        grant,
        tokens,
        credentials(grant, vaultKey).refreshToken,
        vaultKey,
      );
      await tx
        .update(grants)
        .set(secret)
        .where(
          and(
            ownGrant(grantId),
            eq(grants.revision, grant.revision),
            sql`${grants.expiresAt} <= ${tokens.expiresAt.toISOString()}`,
          ),
        );
    });
  }
  function invalidate(grantId: string) {
    return manage("write", async (tx) => {
      await tx.update(grants).set({ reconnect: true }).where(ownGrant(grantId));
    });
  }
  function link(grantId: string, property: GoogleProperty, replace?: string) {
    return manage("write", async (tx) => {
      const grant = await active(tx, grantId);
      await lockSubject(tx, grant.subject);
      if (!grant.services.includes(property.service))
        throw new WorkspaceError(409, "GOOGLE_RECONNECT");
      if (replace) {
        if (property.service !== "search")
          throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
        const [prior] = await tx
          .update(links)
          .set({ unlinkedAt: sql`now()` })
          .where(
            and(
              projectLink(replace),
              eq(links.grantId, grantId),
              eq(links.service, "search"),
              isNull(links.syncedAt),
            ),
          )
          .returning({ id: links.id });
        if (!prior) throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
      }
      const id = randomUUID();
      const result =
        await tx.execute(sql`insert into property_links (workspace_id, project_id,id,grant_id,service,property)
        values (${workspaceId},${projectId},${id},${grantId},${property.service},${JSON.stringify(property)}::jsonb)
        on conflict do nothing returning id`);
      if (!result.rows.length)
        throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
      return id;
    });
  }
  const projectLink = (id: string) =>
    and(
      eq(links.workspaceId, workspaceId),
      eq(links.projectId, projectId),
      eq(links.id, id),
      isNull(links.unlinkedAt),
    );
  function unlink(linkId: string) {
    return manage("write", async (tx) => {
      const [updated] = await tx
        .update(links)
        .set({ unlinkedAt: sql`now()` })
        .where(projectLink(linkId))
        .returning({ id: links.id });
      required(updated);
    });
  }
  function requestSync(linkId: string) {
    return manage("write", async (tx) => {
      const [link] = await tx
        .select({
          status: cursors.status,
          error: sql<GoogleFailure | null>`pedicule.google_connection_error(${links.id})`,
          backoff: sql<boolean>`${cursors.error}='quota' and ${cursors.nextAt}>now()`,
        })
        .from(links)
        .innerJoin(cursors, eq(links.id, cursors.linkId))
        .where(projectLink(linkId))
        .for("update");
      const row = required(link);
      if (row.error) throw new WorkspaceError(409, "GOOGLE_RECONNECT");
      if (row.backoff) throw new WorkspaceError(429, "GOOGLE_QUOTA");
      if (row.status === "syncing" || row.status === "queued")
        throw new WorkspaceError(409, "GOOGLE_SYNC_PENDING");
      await tx
        .update(cursors)
        .set({ nextAt: sql`now()`, status: "queued", error: null })
        .where(eq(cursors.linkId, linkId));
    });
  }

  async function revoke(
    grantId: string,
    confirmedLinkIds: string[],
    revokeRemote: (refreshToken: string) => Promise<void>,
  ) {
    const pending = await manage("write", async (tx) => {
      const [current] = await tx.select().from(grants).where(ownGrant(grantId));
      const grant = required(current);
      await lockSubject(tx, grant.subject);
      const impact = required(
        (await ownerGrants(tx, workspaceId, actor.id)).find(
          (g) => g.id === grantId,
        ),
      );
      if (!impact.canRevoke)
        throw new WorkspaceError(409, "GOOGLE_GRANT_SHARED");
      const confirmed = new Set(confirmedLinkIds);
      if (
        confirmed.size !== impact.affected.length ||
        impact.affected.some((link) => !confirmed.has(link.linkId))
      )
        throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
      const token = credentials(grant, vaultKey).refreshToken;
      if (!token) throw new WorkspaceError(409, "GOOGLE_RECONNECT");
      const revokingAt = new Date();
      await tx.update(grants).set({ revokingAt }).where(ownGrant(grantId));
      return { token, revokingAt };
    });
    let revoked: boolean;
    try {
      await revokeRemote(pending.token);
      revoked = true;
    } catch {
      revoked = false;
    }
    await manage("write", async (tx) => {
      const [done] = await tx
        .update(grants)
        .set({ revokingAt: null, sealed: null, revision: sql`revision+1` })
        .where(
          and(ownGrant(grantId), eq(grants.revokingAt, pending.revokingAt)),
        )
        .returning({ id: grants.id });
      required(done);
    });
    return revoked;
  }

  return {
    isOwner: () =>
      scoped(
        workspaceId,
        projectId,
        "read",
        async (_tx, role) => role === "owner",
      ),
    requireManager: () =>
      scoped(workspaceId, projectId, "read", async (tx, role) => {
        authorize(role, "connections.manage");
        await checkProject(tx);
      }),
    status,
    connect,
    credential,
    refresh,
    invalidate,
    link,
    unlink,
    requestSync,
    revoke,
  };
}
