import { expect, test } from "bun:test";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { libraryState, questionSet, type QuestionInput } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  authSchema,
  libraryService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { setScope } from "../src/tenant";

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

test("only assigned writers can revise and approve project questions, with immutable history and sets", async () => {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Library fixtures require local PostgreSQL");
  }
  const db = connect(DATABASE_URL_UNPOOLED, 1);
  const api = openDatabase(config);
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
