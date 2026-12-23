import { randomBytes } from "node:crypto";
import {
  can,
  normalizeWebsite,
  type ChallengeInput,
  type CurrentUser,
  type DomainInput,
  type SiteDomain,
  type SiteState,
  type SiteProfile,
} from "@repo/contracts";
import { and, eq, desc, inArray, notInArray, sql } from "drizzle-orm";
import type { Database } from "./index";
import {
  tenant,
  authorize,
  required,
  WorkspaceError,
  setScope,
  type Tx,
} from "./tenant";
import { prompts } from "./library-schema";
import { projects } from "./workspace-schema";
import {
  siteProfiles,
  projectDomains,
  products,
  siteReads,
  challenges,
} from "./site-schema";

export class DuplicateDomain extends WorkspaceError {
  constructor(readonly projectId: string) {
    super(409, "DOMAIN_EXISTS");
  }
}

async function queueSite(
  tx: Tx,
  workspaceId: string,
  projectId: string,
  proof: string | null,
) {
  const { rows } = await tx.execute<{ status: string }>(
    sql`select pedicule.queue_site(${workspaceId},${projectId},${proof}) as status`,
  );
  const status = required(rows[0]).status;
  if (status === "limited") throw new WorkspaceError(429, "WEBSITE_LIMIT");
  if (status !== "queued" && status !== "pending")
    throw new WorkspaceError(404, "NOT_FOUND");
}

async function existingSite(tx: Tx, workspaceId: string, hostname: string) {
  const base = hostname.replace(/^www\./, "");
  const [other] = await tx
    .select({ id: siteProfiles.projectId })
    .from(siteProfiles)
    .where(
      and(
        eq(siteProfiles.workspaceId, workspaceId),
        inArray(siteProfiles.hostname, [base, "www." + base]),
      ),
    )
    .orderBy(
      desc(
        sql`pedicule.host_verified(${workspaceId},${siteProfiles.projectId},${siteProfiles.hostname})`,
      ),
      desc(eq(siteProfiles.hostname, hostname)),
      siteProfiles.projectId,
    )
    .limit(1);
  return other;
}

async function createSite(
  tx: Tx,
  workspaceId: string,
  projectId: string,
  url: URL,
) {
  const scope = { workspaceId, projectId, hostname: url.hostname };
  await tx.insert(siteProfiles).values({ ...scope, url: url.href });
  await tx.insert(projectDomains).values(scope);
  await queueSite(tx, workspaceId, projectId, null);
}

export async function startWebsite(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  url: string,
) {
  const site = normalizeWebsite(url);
  if (!site) throw new WorkspaceError(400, "INVALID_WEBSITE");
  const { scoped, audit } = tenant(database, actor);
  return scoped(workspaceId, null, "write", async (tx, role) => {
    authorize(role, "sites.manage");
    const existing = await existingSite(tx, workspaceId, site.hostname);
    if (existing) return { workspaceId, projectId: existing.id };
    authorize(role, "projects.create");
    const name = site.hostname.slice(0, 80);
    const [project] = await tx
      .insert(projects)
      .values({ workspaceId, name })
      .returning({ id: projects.id });
    const projectId = required(project).id;
    await setScope(tx, actor.id, workspaceId, projectId, "");
    await audit(tx, workspaceId, projectId, "project.created", name);
    await createSite(tx, workspaceId, projectId, site);
    return { workspaceId, projectId };
  });
}

export function siteService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped } = tenant(database, actor);
  const scope = { workspaceId, projectId };
  const matches = (
    table:
      | typeof siteProfiles
      | typeof projectDomains
      | typeof siteReads
      | typeof products
      | typeof prompts
      | typeof challenges,
  ) => and(eq(table.workspaceId, workspaceId), eq(table.projectId, projectId));

  async function state(tx: Tx, manage: boolean): Promise<SiteState | null> {
    const [site] = await tx
      .select()
      .from(siteProfiles)
      .where(matches(siteProfiles));
    if (!site || (!manage && !site.reviewed)) return null;
    const { rows } = await tx.execute<{
      challenge_id: string | null;
      status: string;
    }>(sql`select * from pedicule.site_progress(${workspaceId},${projectId})`);
    const jobs = new Map(rows.map((row) => [row.challenge_id, row.status]));
    const active = (id: string | null) =>
      ["queued", "running"].includes(jobs.get(id) ?? "");
    const [latest] = await tx
      .select()
      .from(siteReads)
      .where(matches(siteReads))
      .orderBy(desc(siteReads.readAt))
      .limit(1);
    const entries = await tx
      .select({
        hostname: projectDomains.hostname,
        valid: sql<boolean>`pedicule.host_verified(${workspaceId},${projectId},${projectDomains.hostname})`,
      })
      .from(projectDomains)
      .where(matches(projectDomains))
      .orderBy(
        desc(eq(projectDomains.hostname, site.hostname)),
        projectDomains.hostname,
      );
    const proofs = manage
      ? await tx.select().from(challenges).where(matches(challenges))
      : [];
    const domains = entries.map(({ hostname, valid }): SiteDomain => {
      const proof = proofs.find((item) => item.hostname === hostname);
      if (!proof)
        return {
          hostname,
          status: valid ? "verified" : "unverified",
          challenge: null,
          checking: false,
          lastError: null,
        };
      const { id, method, value, expiresAt, verifiedAt } = proof;
      const lastError =
        jobs.get(id) === "review" ? "unavailable" : proof.lastError;
      const status =
        expiresAt.getTime() <= Date.now()
          ? "expired"
          : lastError === "missing"
            ? "invalid"
            : valid
              ? "verified"
              : "pending";
      return {
        hostname,
        status,
        lastError,
        checking: active(id),
        challenge: {
          id,
          method,
          value,
          expiresAt: expiresAt.toISOString(),
          verifiedAt: verifiedAt?.toISOString() ?? null,
        },
      };
    });
    const offerings = await tx
      .select({ name: products.name })
      .from(products)
      .where(matches(products))
      .orderBy(products.position);
    const read = latest?.data ?? null;
    const {
      url,
      hostname,
      company,
      market,
      description,
      language,
      timeZone,
      exclusions,
      reviewed,
      editedAt,
    } = site;
    return {
      url,
      hostname,
      domains,
      read,
      readAt: latest?.readAt.toISOString() ?? null,
      reading: active(null),
      edited: editedAt !== null,
      monitoringAllowed: domains[0]?.status === "verified",
      profile: {
        company: editedAt ? company : (read?.name ?? ""),
        brandNames: site.brandNames,
        market,
        language: editedAt ? language : (read?.language ?? ""),
        description: editedAt ? description : (read?.description ?? ""),
        timeZone,
        exclusions,
        reviewed,
        products: offerings.map((p) => p.name),
        subdomains: domains.slice(1).map((d) => d.hostname),
      },
    };
  }

  function access<T>(
    mode: "read" | "write",
    action: (tx: Tx, manage: boolean) => Promise<T>,
  ) {
    return scoped(workspaceId, projectId, mode, async (tx, role) => {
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
      if (mode === "write") authorize(role, "sites.manage");
      return action(tx, can(role, "sites.manage"));
    });
  }

  function add(input: DomainInput) {
    const url = required(normalizeWebsite(input.url));
    const hostname = url.hostname;
    return access("write", async (tx) => {
      const current = await state(tx, true);
      if (current) {
        if (current.hostname !== hostname)
          throw new WorkspaceError(409, "PRIMARY_DOMAIN_SET");
        return current;
      }
      if (!input.separate) {
        await setScope(tx, actor.id, workspaceId, "portfolio", "");
        const other = await existingSite(tx, workspaceId, hostname);
        if (other) throw new DuplicateDomain(other.id);
        await setScope(tx, actor.id, workspaceId, projectId, "");
      }
      await createSite(tx, workspaceId, projectId, url);
      return required(await state(tx, true));
    });
  }

  function save(profile: SiteProfile) {
    return access("write", async (tx) => {
      const { products: names, subdomains, ...fields } = profile;
      const [updated] = await tx
        .update(siteProfiles)
        .set({ ...fields, editedAt: sql`now()` })
        .where(matches(siteProfiles))
        .returning({ hostname: siteProfiles.hostname });
      const { hostname } = required(updated);
      const hosts = subdomains.map((value) => value.toLowerCase());
      if (hosts.some((host) => !host.endsWith("." + hostname)))
        throw new WorkspaceError(400, "INVALID_SUBDOMAIN");
      await tx
        .delete(projectDomains)
        .where(
          and(
            matches(projectDomains),
            notInArray(projectDomains.hostname, [hostname, ...hosts]),
          ),
        );
      if (hosts.length)
        await tx
          .insert(projectDomains)
          .values(hosts.map((hostname) => ({ ...scope, hostname })))
          .onConflictDoNothing();
      const removed = and(
        matches(products),
        names.length ? notInArray(products.name, names) : undefined,
      );
      const [used] = await tx
        .select({ id: prompts.id })
        .from(prompts)
        .innerJoin(products, eq(products.id, prompts.productId))
        .where(and(matches(prompts), removed))
        .limit(1);
      if (used) throw new WorkspaceError(409, "PRODUCT_IN_USE");
      await tx.delete(products).where(removed);
      if (names.length)
        await tx
          .insert(products)
          .values(names.map((name, position) => ({ ...scope, name, position })))
          .onConflictDoUpdate({
            target: [products.workspaceId, products.projectId, products.name],
            set: { position: sql`excluded.position` },
          });
      return required(await state(tx, true));
    });
  }

  function issue({ method, hostname: host }: ChallengeInput) {
    const hostname = host.toLowerCase();
    return access("write", async (tx) => {
      const [domain] = await tx
        .select({ activeId: challenges.id })
        .from(projectDomains)
        .leftJoin(
          challenges,
          and(
            matches(challenges),
            eq(challenges.hostname, projectDomains.hostname),
            eq(challenges.method, method),
            sql`${challenges.expiresAt} > clock_timestamp()`,
          ),
        )
        .where(
          and(matches(projectDomains), eq(projectDomains.hostname, hostname)),
        );
      if (!required(domain).activeId) {
        const value =
          "pedicule-verification=" + randomBytes(32).toString("base64url");
        await tx
          .delete(challenges)
          .where(and(matches(challenges), eq(challenges.hostname, hostname)));
        await tx.execute(sql`insert into verification_challenges(workspace_id,project_id,hostname,method,value)
          values(${workspaceId},${projectId},${hostname},${method},${value})`);
      }
      return required(await state(tx, true));
    });
  }

  function request(proof: string | null) {
    return access("write", async (tx) => {
      await queueSite(tx, workspaceId, projectId, proof);
      return required(await state(tx, true));
    });
  }
  return { add, save, issue, request, get: () => access("read", state) };
}
