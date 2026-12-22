import { expect, test } from "bun:test";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import { inArray, sql } from "drizzle-orm";
import { connect } from "../src/connection";
import {
  authSchema,
  openDatabase,
  operatorService,
  scheduledProject,
  workspaceService,
} from "../src";
import { setScope } from "../src/tenant";
import { projectAccess, projects } from "../src/workspace-schema";

function fixture(name: string) {
  const id = crypto.randomUUID();
  return {
    id,
    email: id + "@example.org",
    name,
    emailVerified: true,
    createdAt: new Date(),
  };
}

test("a single pooled connection isolates projects, invitations and scheduled grants", async () => {
  const config = readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "1" });
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  const workerConfig = readWorkerDatabaseConfig(process.env);
  for (const url of [
    config.DATABASE_URL,
    workerConfig.DATABASE_URL,
    DATABASE_URL_UNPOOLED,
  ]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Isolation fixtures require local PostgreSQL");
  }
  const db = openDatabase(config);
  const worker = openDatabase(workerConfig);
  const owner = connect(DATABASE_URL_UNPOOLED, 1);
  const alice = fixture("Agency");
  const bob = fixture("Client");
  const edit = fixture("Editor");
  const users = [alice, bob, edit];
  const agency = workspaceService(db, alice);
  const editor = workspaceService(db, edit);
  const client = workspaceService(db, bob);
  try {
    await db.db.insert(authSchema.user).values(users);
    const {
      rows: [runtime],
    } = await db.db.execute(
      sql`select rolsuper,rolbypassrls from pg_roles where rolname=current_user`,
    );
    expect(runtime).toMatchObject({ rolsuper: false, rolbypassrls: false });
    const admin = operatorService(db, alice);
    expect(await admin.allowed()).toBe(false);
    await expect(admin.overview(7)).rejects.toMatchObject({ status: 403 });
    await expect(
      db.db
        .execute(sql`insert into pedicule.operators values (${bob.id})`)
        .execute(),
    ).rejects.toThrow();
    await owner`insert into pedicule.operators(user_id) values (${alice.id})`;
    expect(await admin.allowed()).toBe(true);
    expect(await operatorService(db, bob).allowed()).toBe(false);
    await expect(operatorService(db, bob).overview(30)).rejects.toMatchObject({
      status: 403,
    });
    const summary = await admin.overview(90);
    expect(summary.accounts).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(summary)).not.toContain(alice.email);
    await owner`delete from pedicule.operators where user_id=${alice.id}`;
    await expect(admin.overview(7)).rejects.toMatchObject({ status: 403 });
    const { id: w } = await agency.createWorkspace("Studio");
    const { id: other } = await client.createWorkspace("Separate");
    const first = await agency.createProject(w, "North");
    const second = await agency.createProject(w, "South");
    const foreign = await client.createProject(other, "Hidden");
    const input = {
      email: edit.email,
      role: "editor" as const,
      projectIds: [first.id],
    };
    const expired = await agency.invite(w, input);
    await owner`update invitations set expires_at=now()-interval '1 day' where workspace_id=${w} and email=${edit.email}`;
    await expect(editor.accept(expired.token)).rejects.toMatchObject({
      status: 404,
    });
    expect(await agency.listInvitations(w)).toEqual([]);
    const { token } = await agency.invite(w, input);
    await editor.accept(token);
    const scopedRows = (actor: string, workspace: string, project: string) =>
      db.db.transaction(async (tx) => {
        await setScope(tx, actor, workspace, project, "");
        return tx.select({ id: projects.id }).from(projects);
      });
    for (let i = 0; i < 3; i++) {
      expect(await scopedRows(alice.id, w, first.id)).toEqual([
        { id: first.id },
      ]);
      expect(await scopedRows(edit.id, w, second.id)).toHaveLength(0);
      expect(await scopedRows(alice.id, w, second.id)).toEqual([
        { id: second.id },
      ]);
      expect(await scopedRows(edit.id, w, first.id)).toEqual([
        { id: first.id },
      ]);
      expect(await scopedRows(alice.id, other, foreign.id)).toHaveLength(0);
      expect(await scopedRows(bob.id, other, foreign.id)).toEqual([
        { id: foreign.id },
      ]);
    }
    await expect(
      db.db.transaction(async (tx) => {
        await setScope(tx, alice.id, w, "portfolio", "");
        await tx
          .insert(projectAccess)
          .values({ workspaceId: w, userId: edit.id, projectId: foreign.id });
      }),
    ).rejects.toMatchObject({ cause: { code: "23503" } });
    const hidden = await db.db
      .execute(sql`select id from workspaces union all select id from projects
      union all select workspace_id from workspace_members union all select workspace_id from project_access
      union all select id from invitations union all select invitation_id from invitation_projects
      union all select id from audit_events union all select project_id from project_service_grants`);
    expect(hidden.rows).toHaveLength(0);
    await db.db.transaction(async (tx) => {
      await setScope(tx, edit.id, w, second.id, "");
      expect(
        await tx.update(projects).set({ name: "Denied" }).returning(),
      ).toHaveLength(0);
    });
    const changes = await editor.updateProject(w, first.id, {
      name: "Renamed",
    });
    expect(changes.name).toBe("Renamed");
    expect((await agency.getProject(w, second.id)).name).toBe(second.name);
    await agency.removeMember(w, edit.id);
    await expect(editor.getProject(w, first.id)).rejects.toMatchObject({
      status: 404,
    });
    expect(await scopedRows(edit.id, w, first.id)).toHaveLength(0);

    await agency.updateProject(w, first.id, { scheduled: true });
    const [grant] = await owner<
      { grantId: string; projectId: string; workspaceId: string }[]
    >`select id as "grantId",project_id as "projectId",workspace_id as "workspaceId" from project_service_grants where workspace_id=${w} and project_id=${first.id}`;
    for (const query of [
      sql`select id from "user"`,
      sql`select id from session`,
      sql`select id from account`,
      sql`select id from invitations`,
      sql`select id from project_service_grants`,
    ]) {
      await expect(
        Promise.resolve(worker.db.execute(query)),
      ).rejects.toMatchObject({
        cause: { code: "42501" },
      });
    }
    await expect(
      Promise.resolve(
        db.db.execute(sql`select id from project_service_grants`),
      ),
    ).rejects.toMatchObject({ cause: { code: "42501" } });
    expect(
      (await worker.db.execute(sql`select id from projects`)).rows,
    ).toHaveLength(0);
    await worker.db.transaction(async (tx) => {
      await setScope(tx, alice.id, w, first.id, "");
      expect(
        (await tx.execute(sql`select id from projects`)).rows,
      ).toHaveLength(0);
    });
    if (!grant) throw new Error("Missing service grant");
    expect(await scheduledProject(worker, grant)).toEqual({
      id: first.id,
      name: "Renamed",
    });
    expect(
      await scheduledProject(worker, { ...grant, projectId: second.id }),
    ).toBeNull();
    expect(
      await scheduledProject(worker, {
        ...grant,
        grantId: crypto.randomUUID(),
      }),
    ).toBeNull();
    await agency.updateProject(w, first.id, { scheduled: false });
    expect(await scheduledProject(worker, grant)).toBeNull();
    await agency.updateProject(w, first.id, { scheduled: true });
    expect(await scheduledProject(worker, grant)).toBeNull();
    const history =
      await owner`select * from audit_events where workspace_id=${w}`;
    expect(history).toContainEqual(
      expect.objectContaining({
        actor_id: edit.id,
        project_id: first.id,
        action: "project.renamed",
      }),
    );
    expect(JSON.stringify(history)).not.toContain(token);
  } finally {
    await db.db.delete(authSchema.user).where(
      inArray(
        authSchema.user.id,
        users.map((u) => u.id),
      ),
    );
    await owner.close();
    await worker.close();
    await db.close();
  }
}, 30000);
