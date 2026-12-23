import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  classifyQuestion,
  extractMentions,
  dashboardRecords,
  dashboardViewInput,
  libraryState,
  questionSet,
  reportGroups,
  unmeasuredPrompts,
  type QuestionInput,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  authSchema,
  libraryService,
  openDatabase,
  reportService,
  siteService,
  workspaceService,
} from "../src";
import { catalogEntities } from "../src/analysis";
import { connect } from "../src/connection";
import { required, setScope } from "../src/tenant";

function actor(name: string) {
  const id = crypto.randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
}

function localDatabase() {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Library fixtures require local PostgreSQL");
  }
  const db = connect(DATABASE_URL_UNPOOLED, 1);
  const api = openDatabase(config);
  return { db, api };
}

test("only assigned writers can revise and approve project questions, with immutable history and sets", async () => {
  const { db, api } = localDatabase();
  const owner = actor("Owner"),
    editor = actor("Editor"),
    viewer = actor("Viewer");
  const agency = workspaceService(api, owner);
  try {
    await api.db.insert(authSchema.user).values([owner, editor, viewer]);
    const { id: w } = await agency.createWorkspace("Library");
    const { id: p } = await agency.createProject(w, "Reports");
    const { id: other } = await agency.createProject(w, "Other");
    for (const [member, role] of [
      [editor, "editor"],
      [viewer, "viewer"],
    ] as const) {
      const invite = await agency.invite(w, {
        email: member.email,
        role,
        projectIds: [p],
      });
      await workspaceService(api, member).accept(invite.token);
    }
    const profile = {
      company: "Northstar",
      brandNames: {
        aliases: ["NorthstarHQ"],
        exclusions: ["NorthstarHQ Theater"],
      },
      language: "en",
      market: "India",
      timeZone: "Asia/Kolkata",
      description: "",
      exclusions: [],
      subdomains: [],
      products: ["Desk", "Cloud"],
      reviewed: true,
    };
    const sites = siteService(api, owner, w, p);
    const writer = libraryService(api, editor, w, p);
    const reader = libraryService(api, viewer, w, p);
    const otherLibrary = libraryService(api, owner, w, other);
    await expect(writer.get()).rejects.toMatchObject({
      code: "PROFILE_REQUIRED",
    });
    for (const projectId of [p, other]) {
      const site = siteService(api, owner, w, projectId);
      await site.add({ url: "https://" + projectId + ".invalid/" });
      await site.save(profile);
    }
    await expect(
      libraryService(api, editor, w, other).get(),
    ).rejects.toMatchObject({ status: 404 });
    const { products } = libraryState.parse(await writer.get());
    const productId = products[0]!.id;
    const buyer = { name: "Founders", evidence: "Interview" };
    await expect(reader.saveLabel("buyers", null, buyer)).rejects.toMatchObject(
      { status: 403 },
    );
    const { id: buyerId } = await writer.saveLabel("buyers", null, buyer);
    await expect(
      writer.saveLabel("buyers", null, { ...buyer, name: "FOUNDERS" }),
    ).rejects.toMatchObject({ code: "DUPLICATE_NAME" });
    const { id: foreign } = await otherLibrary.saveLabel("buyers", null, buyer);
    const { id: topicId } = await writer.saveLabel("topics", null, {
      name: "Accounting",
      evidence: "Home page",
    });
    const details = {
      aliases: ["HQ"],
      exclusions: ["HQ Tower"],
      evidence: "Customer call",
    };
    await writer.saveProduct(productId, details);
    const rival = {
      name: "Orbit",
      domains: ["orbit.invalid"],
      confirmed: false,
      aliases: ["Orb"],
      exclusions: [],
      evidence: "Referral",
    };
    const { id: rivalId } = await writer.saveRival(null, rival);
    const input: QuestionInput = {
      productId,
      buyerId,
      topicId,
      text: "Can Orb track expenses?",
      language: "en",
      market: "India",
      journey: "decision",
      intent: "Purchase",
      constraints: "",
      targetUrl: "https://reports.invalid/desk",
      source: "manual",
      track: "monitoring",
      evidence: "Support",
    };
    await expect(
      writer.importQuestions([input, { ...input, buyerId: foreign }]),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      writer.saveView({ name: "Other", filters: { buyerId: foreign } }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await reader.get()).prompts).toHaveLength(0);
    const view = await writer.saveView({
      name: "Founders",
      filters: { buyerId },
    });
    expect((await reader.get()).views).toEqual([view]);
    await expect(otherLibrary.deleteView(view.id)).rejects.toMatchObject({
      status: 404,
    });
    await writer.deleteView(view.id);
    const { id, kind } = await writer.create(input);
    expect(kind).toBe("discovery");
    await expect(
      writer.create({ ...input, text: "Can ORB track expenses" }),
    ).rejects.toMatchObject({ code: "DUPLICATE_QUESTION" });
    await expect(
      sites.save({ ...profile, products: ["Cloud"] }),
    ).rejects.toMatchObject({ code: "PRODUCT_IN_USE" });
    await writer.saveRival(rivalId, { ...rival, confirmed: true });
    await writer.saveRival(null, { ...rival, name: "Suggested" });
    const imported = await writer.importQuestions([
      input,
      { ...input, market: "Japan" },
      { ...input, market: "JAPAN" },
    ]);
    expect(imported).toEqual({ imported: 1, duplicates: 2 });
    const variant = await writer.create({
      ...input,
      text: "Can HQ compare with Orb?",
      source: "variant",
      track: "experiment",
    });
    expect(variant.kind).toBe("comparison");
    const rows = (await reader.get()).prompts;
    const csv = rows.find((q) => q.source === "csv")!;
    const items = rows.map(({ id, revision }) => ({ id, revision }));
    await expect(writer.freeze()).rejects.toMatchObject({
      code: "NO_APPROVED_QUESTIONS",
    });
    await expect(
      reader.review({ items, status: "approved" }),
    ).rejects.toMatchObject({ status: 403 });
    await writer.review({ items, status: "approved" });
    const first = questionSet.parse(await writer.freeze());
    expect(first.context.brandNames).toEqual(profile.brandNames);
    expect(classifyQuestion("How much is NorthstarHQ?", first.context)).toBe(
      "branded",
    );
    expect(
      classifyQuestion("Where is NorthstarHQ Theater?", first.context),
    ).toBe("discovery");
    const hits = extractMentions(
      "NorthstarHQ Theater. NorthstarHQ and Desk.",
      catalogEntities(first.context),
    );
    expect(hits.map((h) => [h.quote, h.name])).toEqual([
      ["NorthstarHQ", "Northstar"],
      ["Desk", "Northstar"],
    ]);
    expect(hits[1]?.product).toBe("Desk");
    await sites.save({
      ...profile,
      brandNames: { aliases: ["Northstar Tools"], exclusions: [] },
    });
    expect(first.questions).toHaveLength(2);
    expect(first.questions.every((q) => q.kind === "branded")).toBe(true);
    expect(first.context.competitors).toEqual([
      { ...rival, id: rivalId, confirmed: true },
    ]);
    await expect(otherLibrary.getSet(first.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(otherLibrary.history(id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      writer.edit(id, { ...input, market: "Japan", revision: 1 }),
    ).rejects.toMatchObject({ code: "DUPLICATE_QUESTION" });
    const next = {
      ...input,
      text: "What is a good accounting tool?",
      targetUrl: "https://reports.invalid/accounting",
      revision: 1,
    };
    const attempts = await Promise.allSettled([
      writer.edit(id, next),
      writer.edit(id, next),
    ]);
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    expect(attempts.find((a) => a.status === "rejected")).toMatchObject({
      reason: { code: "STALE_REVISION" },
    });
    await expect(
      writer.review({ items, status: "archived" }),
    ).rejects.toMatchObject({ code: "STALE_REVISION" });
    expect(
      (await reader.history(id)).map((r) => [
        r.question.revision,
        r.question.status,
        r.question.kind,
        r.actorName,
      ]),
    ).toEqual([
      [2, "draft", "discovery", "Editor"],
      [1, "approved", "branded", "Editor"],
      [1, "draft", "discovery", "Editor"],
    ]);
    await writer.saveRival(rivalId, {
      ...rival,
      aliases: ["Changed"],
      confirmed: true,
    });
    await writer.saveLabel("buyers", buyerId, { ...buyer, name: "CFOs" });
    await writer.saveProduct(productId, { ...details, aliases: ["Finance"] });
    await writer.review({
      items: [{ id: csv.id, revision: 1 }],
      status: "paused",
    });
    await expect(writer.freeze()).rejects.toMatchObject({
      code: "NO_APPROVED_QUESTIONS",
    });
    await writer.review({ items: [{ id, revision: 2 }], status: "approved" });
    const second = await writer.freeze();
    expect(second.version).toBe(2);
    expect(second.context.brandNames?.aliases).toEqual(["Northstar Tools"]);
    expect(second.questions).toMatchObject([
      { id, revision: 2, text: next.text, targetUrl: next.targetUrl },
    ]);
    await writer.review({ items: [{ id, revision: 2 }], status: "archived" });
    expect(await reader.getSet(first.id)).toEqual(first);
    expect((await reader.get()).sets.map((s) => s.count)).toEqual([1, 2]);
    for (const table of [
      "prompt_revisions",
      "prompt_reviews",
      "prompt_sets",
      "prompt_set_members",
    ]) {
      await expect(
        api.db.transaction(async (tx) => {
          await setScope(tx, editor.id, w, p, "");
          await tx.execute(sql`delete from ${sql.identifier(table)}`);
        }),
      ).rejects.toMatchObject({ cause: { code: "42501" } });
    }
    await expect(
      api.db.transaction(async (tx) => {
        await setScope(tx, viewer.id, w, p, "");
        await tx.execute(
          sql`insert into topics (workspace_id,project_id,name,data) values (${w},${p},'Extra','{}')`,
        );
      }),
    ).rejects.toMatchObject({ cause: { code: "42501" } });
    await api.db.transaction(async (tx) => {
      await setScope(tx, editor.id, w, other, "");
      const { rows } = await tx.execute(
        sql`select id from buyers union all select id from prompts union all select id from prompt_sets`,
      );
      expect(rows).toHaveLength(0);
    });
    await expect(
      api.db.transaction(async (tx) => {
        await setScope(tx, editor.id, w, p, "");
        await tx.execute(
          sql`insert into prompt_set_members select * from prompt_set_members where set_id=${first.id}`,
        );
      }),
    ).rejects.toMatchObject({ cause: { code: "23505" } });
  } finally {
    await db`delete from "user" where id in (${owner.id},${editor.id},${viewer.id})`;
    await Promise.all([db.close(), api.close()]);
  }
}, 30000);

test("dashboard filters, cursors and shared views stay within the selected project and snapshot", async () => {
  const { db, api } = localDatabase();
  const owner = actor("Owner"),
    editor = actor("Editor"),
    viewer = actor("Viewer");
  try {
    await api.db.insert(authSchema.user).values([owner, editor, viewer]);
    const {
      workspaceId,
      projectId,
      otherId,
      buyerId,
      promptId,
    }: {
      workspaceId: string;
      projectId: string;
      otherId: string;
      buyerId: string;
      promptId: string;
    } = JSON.parse(
      execFileSync(
        "bun",
        ["--no-env-file", "tests/report-data.ts", owner.id, "insights"],
        { cwd: new URL("../", import.meta.url), encoding: "utf8" },
      ),
    );
    const agency = workspaceService(api, owner);
    for (const [member, role] of [
      [editor, "editor"],
      [viewer, "viewer"],
    ] as const) {
      const invite = await agency.invite(workspaceId, {
        email: member.email,
        role,
        projectIds: [projectId],
      });
      await workspaceService(api, member).accept(invite.token);
    }
    const admin = reportService(api, owner, workspaceId, projectId);
    const writer = reportService(api, editor, workspaceId, projectId);
    const reader = reportService(api, viewer, workspaceId, projectId);
    const other = reportService(api, owner, workspaceId, otherId);
    const library = libraryService(api, editor, workspaceId, projectId);
    const status = await reader.status();
    expect(status).toMatchObject({
      latest: "2026-02-01T12:00:00.000Z",
      running: 0,
      reviewed: true,
      company: "Acme",
      timeZone: "UTC",
      markets: ["Canada", "India"],
      languages: ["en"],
    });
    expect(status.assistants).toHaveLength(2);
    const day = { from: "2026-02-01", to: "2026-02-01", timeZone: "UTC" };
    const query = {
      ...day,
      market: "India",
      buyerId,
      previousFrom: "2026-01-01",
      previousTo: "2026-01-01",
    };
    const snapshot = await reader.report(query);
    const id = snapshot.snapshotId;
    expect(snapshot.metrics.eligible).toBe(7);
    expect(
      snapshot.channels.find((c) => c.channel === "app")?.trend?.previousCount,
    ).toBe(10);
    expect(
      snapshot.channels.find((c) => c.channel === "api")?.trend?.previousCount,
    ).toBe(0);
    await admin.rebuild(day);
    expect((await reader.report(query)).snapshotId).toBe(id);
    await db`update report_daily set records=(select jsonb_agg(r-'buyerId'-'source') from jsonb_array_elements(records) r)
      where workspace_id=${workspaceId} and project_id=${projectId}`;
    expect((await reader.report(query)).snapshotId).toBe(id);

    const first = reportGroups.parse(
      await reader.groups(id, { by: "assistant", limit: 1 }),
    );
    expect(first.rows).toMatchObject([
      {
        channel: "app",
        metrics: { mentionRate: { numerator: 1, denominator: 3 } },
      },
    ]);
    const cursor = required(first.next);
    const last = await reader.groups(id, { by: "assistant", cursor, limit: 1 });
    expect(last.rows).toMatchObject([
      {
        channel: "api",
        metrics: { mentionRate: { numerator: 2, denominator: 4 } },
      },
    ]);
    expect(last.next).toBeNull();
    await expect(
      reader.groups(id, { by: "journey", cursor }),
    ).rejects.toMatchObject({ code: "INVALID_CURSOR" });
    const misses = reportGroups.parse(
      await reader.groups(id, {
        by: "promptId",
        misses: "true",
        channel: "api",
      }),
    );
    expect(misses.rows).toMatchObject([
      {
        metrics: { eligible: 2 },
        question: { status: "approved", revision: 1 },
      },
    ]);
    const missedId = required(misses.rows[0]).value;
    const scoped = {
      promptId: missedId,
      channel: "api",
      result: "missed",
      limit: 1,
    } as const;
    const a = dashboardRecords.parse(await reader.records(id, scoped));
    expect(a).toMatchObject({
      eligible: 2,
      mentioned: 0,
      total: 2,
      rows: [{ buyerId, source: "csv", promptId: missedId }],
    });
    const b = await reader.records(id, { ...scoped, cursor: required(a.next) });
    expect(b.rows).toHaveLength(1);
    expect(b.next).toBeNull();
    expect(b.rows[0]?.observationId).not.toBe(a.rows[0]?.observationId);
    const all = await reader.report(day);
    await expect(
      reader.records(all.snapshotId, { ...scoped, cursor: required(a.next) }),
    ).rejects.toMatchObject({ code: "INVALID_CURSOR" });
    expect(
      (await reader.records(id, { promptId, result: "mentioned" })).total,
    ).toBe(3);
    const variants = unmeasuredPrompts.parse(
      await reader.unmeasured(id, { variants: "true" }),
    );
    expect(variants.rows).toMatchObject([
      { source: "variant", status: "draft" },
    ]);
    expect(
      (await reader.groups(id, { by: "promptId", variants: "true" })).rows,
    ).toEqual([]);

    const sites = siteService(api, owner, workspaceId, projectId);
    const original = required(await sites.get()).profile;
    await sites.save({
      ...original,
      brandNames: { aliases: ["accounting tools"], exclusions: [] },
    });
    expect(
      (await reader.unmeasured(all.snapshotId, { variants: "true" })).rows,
    ).toEqual([]);
    const branded = await reader.report({ ...day, cohort: "branded" });
    expect(
      (await reader.unmeasured(branded.snapshotId, { variants: "true" })).rows,
    ).toMatchObject([{ kind: "branded" }]);
    expect((await reader.get(all.snapshotId)).metrics).toEqual(all.metrics);
    await sites.save(original);
    const input = dashboardViewInput.parse({
      name: "Variants",
      filters: snapshot.filters,
      page: "prompts",
      variants: true,
      unmeasured: true,
    });
    const view = await writer.saveView(input);
    const legacy = await library.saveView({
      name: "Library",
      filters: { buyerId },
    });
    expect(await reader.views()).toEqual([view]);
    expect(await library.views()).toEqual([legacy]);
    expect(await other.views()).toEqual([]);
    await expect(writer.saveView(input)).rejects.toMatchObject({
      code: "DUPLICATE_NAME",
    });
    await expect(reader.saveView(input)).rejects.toMatchObject({ status: 403 });
    await expect(reader.deleteView(view.id)).rejects.toMatchObject({
      status: 403,
    });
    await expect(library.deleteView(view.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(writer.deleteView(legacy.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(other.deleteView(view.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(other.groups(id, { by: "assistant" })).rejects.toMatchObject({
      status: 404,
    });
    await expect(other.records(id, {})).rejects.toMatchObject({ status: 404 });
    await expect(other.unmeasured(id, {})).rejects.toMatchObject({
      status: 404,
    });
    await writer.deleteView(view.id);
    expect(await reader.views()).toEqual([]);
  } finally {
    await db`delete from "user" where id in (${owner.id},${editor.id},${viewer.id})`;
    await Promise.all([db.close(), api.close()]);
  }
}, 30000);
