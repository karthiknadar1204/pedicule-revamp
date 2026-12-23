import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import { deliverySite } from "../../../apps/worker/tests/delivery-site";
import {
  authSchema,
  openDatabase,
  siteService,
  taskRunner,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { tenant, type Tx } from "../src/tenant";
import {
  queueDelivery,
  deliveryState,
  verifyDelivery,
} from "../src/verify-delivery";

function article(copy: string, script: string) {
  return new Response(
    `<html><title>Product photography</title><body><article>
    <h1>Editing your product photos</h1>
    <p>Learn to create an attractive product photo for your online shop using the original image.</p>
    <p>${copy}</p></article><script>${script}</script></body></html>`,
    { headers: { "Content-Type": "text/html" } },
  );
}

test("21A/B/C · verify controlled website edits, published URLs, publisher confirmation and rollback", async () => {
  const config = readDatabaseConfig(process.env);
  const workerConfig = readWorkerDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [
    config.DATABASE_URL,
    workerConfig.DATABASE_URL,
    DATABASE_URL_UNPOOLED,
  ])
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Delivery cases require isolated PostgreSQL");
  const api = openDatabase(config);
  const worker = openDatabase(workerConfig);
  const owner = connect(DATABASE_URL_UNPOOLED, 1);
  const runner = taskRunner(worker);
  const id = randomUUID();
  const actor = {
    id,
    name: "Owner",
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
  const url = "http://studio.example/guide";
  const publisher = "http://publisher.example/comparison";
  const first = "Start by aligning the background and cropping to a square.";
  const edited =
    "Open Magnify, upload the product photo, choose a neutral studio backdrop and generate the final listing photograph.";
  let send = () => article(first, "");
  const server = await deliverySite((request) => {
    const path = new URL(request.url).pathname;
    if (path === "/robots.txt")
      return new Response("User-agent: *\nDisallow: /private");
    if (path === "/sitemap.xml") return new Response(null, { status: 404 });
    if (path === "/other") return article(edited, "");
    return send();
  });
  try {
    await api.db.insert(authSchema.user).values(actor);
    const directory = workspaceService(api, actor);
    const { id: w } = await directory.createWorkspace("Publication");
    const { id: p } = await directory.createProject(w, "Studio");
    const site = siteService(api, actor, w, p);
    await site.add({ url });
    await site.save({
      company: "Magnify",
      market: "India",
      timeZone: "Asia/Kolkata",
      language: "en",
      description: "",
      exclusions: ["/excluded"],
      products: [],
      subdomains: [],
      reviewed: true,
    });
    const scope = { workspaceId: w, projectId: p };
    const run = <T>(fn: (tx: Tx) => Promise<T>) =>
      tenant(api, actor).scoped(w, p, "write", fn);
    const queue = (page: string, destination: string) =>
      run((tx) => queueDelivery(tx, scope, page, destination));
    const state = (task: string) => run((tx) => deliveryState(tx, scope, task));
    const acceptedAt = new Date().toISOString();
    async function inspect(page: string) {
      const taskId = await queue(page, page);
      expect(await state(taskId)).toBe("pending");
      expect(await runner.claim(taskId, "website")).toBe(1);
      const input = await runner.siteInput(taskId, 1);
      if (input?.kind !== "page_audit") throw new Error("Missing inspection");
      const result = await server.inspect(input.page);
      expect(await runner.completePage(taskId, 1, result)).toBe(true);
      return taskId;
    }
    const verify = (input: Parameters<typeof verifyDelivery>[2]) =>
      run((tx) => verifyDelivery(tx, scope, input));
    for (const page of [
      "http://studio.example/excluded/new",
      "http://127.0.0.1/",
      "http://studio.example:3333/",
      "http://external.example/",
    ])
      await expect(queue(page, url)).rejects.toMatchObject({
        code: "DELIVERY_SCOPE",
      });
    await expect(queue(url, publisher)).rejects.toMatchObject({
      code: "DELIVERY_SCOPE",
    });
    expect(await state(await inspect("http://studio.example/private"))).toBe(
      "failed",
    );
    const beforeId = await inspect(url);
    expect(await state(beforeId)).toBe("ready");
    const action = {
      url,
      destination: url,
      acceptedAt,
      taskId: beforeId,
      publishedAt: new Date().toISOString(),
      previousPublishedAt: null,
      confirmation: null,
      rollback: false,
    };
    await expect(verify(action)).rejects.toMatchObject({
      code: "DELIVERY_TIME",
    });
    send = () => article(first, "analytics(1)");
    const unchanged = await inspect(url);
    await expect(
      verify({ ...action, taskId: unchanged }),
    ).rejects.toMatchObject({ code: "DELIVERY_UNCHANGED" });
    send = () => new Response(null, { status: 503 });
    const failed = await inspect(url);
    expect(await state(failed)).toBe("failed");
    await expect(verify({ ...action, taskId: failed })).rejects.toMatchObject({
      code: "DELIVERY_FAILED",
    });
    send = () => Response.redirect("http://studio.example/other", 302);
    expect(await state(await inspect(url))).toBe("failed");
    send = () => article(edited, "");
    const changed = await inspect(url);
    const verified = await verify({ ...action, taskId: changed });
    expect(verified).toMatchObject({
      beforeId,
      afterId: changed,
      newPage: false,
    });
    expect(verified.afterHash).not.toBe(verified.beforeHash);
    const rollback = {
      ...action,
      rollback: true,
      previousPublishedAt: action.publishedAt,
      publishedAt: new Date().toISOString(),
    };
    send = () =>
      article("An entirely new version without any prior record.", "");
    await expect(
      verify({ ...rollback, taskId: await inspect(url) }),
    ).rejects.toMatchObject({ code: "DELIVERY_ROLLBACK" });
    send = () => article(first, "analytics(2)");
    expect(
      await verify({ ...rollback, taskId: await inspect(url) }),
    ).toMatchObject({ beforeId: changed, newPage: false });
    await expect(verify({ ...action, taskId: changed })).rejects.toMatchObject({
      code: "DELIVERY_FAILED",
    });

    const newUrl = url + "/landing";
    send = () => new Response(null, { status: 404 });
    const missing = await inspect(newUrl);
    expect(await state(missing)).toBe("missing");
    const publishedAt = new Date().toISOString();
    send = () => article(edited, "");
    expect(
      await verify({
        ...action,
        url: newUrl,
        publishedAt,
        taskId: await inspect(newUrl),
      }),
    ).toMatchObject({ beforeId: missing, beforeHash: null, newPage: true });
    const unknown = url + "/unknown";
    await expect(
      verify({
        ...action,
        url: unknown,
        publishedAt,
        taskId: await inspect(unknown),
      }),
    ).rejects.toMatchObject({ code: "DELIVERY_BASELINE" });

    const external = {
      ...action,
      url: publisher,
      destination: publisher,
      publishedAt,
      taskId: await inspect(publisher),
    };
    await expect(verify(external)).rejects.toMatchObject({
      code: "DELIVERY_CONFIRMATION",
    });
    expect(
      await verify({
        ...external,
        confirmation: "Publisher confirmed and published the Magnify guide.",
      }),
    ).toMatchObject({ beforeId: null, afterId: external.taskId });
  } finally {
    await server.close();
    await owner`delete from "user" where id=${id}`;
    await Promise.all([owner.close(), api.close(), worker.close()]);
  }
}, 30000);
