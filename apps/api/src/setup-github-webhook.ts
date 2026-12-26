import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { setupRepositoryOption } from "@repo/contracts";
import { githubInstallationEvent, type Database } from "@repo/db";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod/mini";
import type { WorkflowControl } from "./workflows";

const { installationId, repositoryId, fullName } = setupRepositoryOption.shape;
const payload = z.object({
  action: z.string(),
  installation: z.object({
    id: installationId,
    app_id: z.optional(installationId),
  }),
  repositories_removed: z.optional(
    z.array(
      z.object({
        id: z.optional(repositoryId),
        full_name: fullName,
      }),
    ),
  ),
});

function verify(
  secret: string,
  body: Uint8Array,
  signature: string | undefined,
) {
  if (!signature || !/^sha256=[0-9a-f]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}

function lifecycle(event: string | undefined, action: string) {
  if (
    event === "installation" &&
    (action === "deleted" || action === "suspend")
  )
    return action;
  if (
    event === "installation_repositories" &&
    (action === "added" || action === "removed")
  )
    return action;
  return null;
}

async function claim(cache: Bun.RedisClient, key: string, digest: string) {
  const processing = "processing:" + digest;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await cache.send("SET", [key, processing, "NX", "EX", "60"]))
      return "claimed";
    const previous = await cache.get(key);
    if (!previous) continue;
    if (previous === digest) return 204;
    if (previous !== processing) return 409;
    await Bun.sleep(50);
  }
  return 503;
}

export function githubWebhook(
  database: Database,
  env: Record<string, string | undefined>,
  workflows: Pick<WorkflowControl, "setup"> | undefined,
) {
  const api = new Hono();
  const secret = env.GITHUB_APP_WEBHOOK_SECRET;
  const appId = env.GITHUB_APP_ID;
  const cache =
    secret && appId && /^[1-9]\d*$/.test(appId) && env.REDIS_URL
      ? new Bun.RedisClient(env.REDIS_URL, {
          connectionTimeout: 2000,
          maxRetries: 1,
        })
      : null;
  api.post("/", bodyLimit({ maxSize: 25 * 1024 * 1024 }), async (c) => {
    if (!cache || !secret) return c.body(null, 503);
    const body = new Uint8Array(await c.req.arrayBuffer());
    if (!verify(secret, body, c.req.header("x-hub-signature-256")))
      return c.body(null, 401);
    const event = c.req.header("x-github-event");
    if (event !== "installation" && event !== "installation_repositories")
      return c.body(null, 204);
    const delivery = c.req.header("x-github-delivery");
    if (!delivery || !/^[\w-]{1,128}$/.test(delivery)) return c.body(null, 400);
    let data: unknown;
    try {
      data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    } catch {
      return c.body(null, 400);
    }
    const parsed = payload.safeParse(data);
    if (!parsed.success) return c.body(null, 400);
    const { installation, repositories_removed } = parsed.data;
    if (
      installation.app_id !== undefined &&
      String(installation.app_id) !== appId
    )
      return c.body(null, 403);
    const action = lifecycle(event, parsed.data.action);
    if (!action) return c.body(null, 204);
    const removed =
      action === "removed"
        ? repositories_removed?.map(({ id, full_name }) => ({
            id,
            fullName: full_name,
          }))
        : [];
    if (!removed) return c.body(null, 400);
    const namespace = "pedicule:github-webhook:" + appId + ":";
    const key = namespace + "delivery:" + delivery;
    const digest = createHash("sha256").update(body).digest("hex");
    const result = await claim(cache, key, digest);
    if (result !== "claimed") return c.body(null, result);
    let projects: string[];
    try {
      projects = await githubInstallationEvent(database, installation.id, {
        action,
        removed,
      });
    } catch (error) {
      await cache.del(key);
      throw error;
    }
    await cache.send("SET", [key, digest, "EX", String(24 * 60 * 60)]);
    const dispatch = workflows?.setup;
    if (dispatch)
      await Promise.allSettled(projects.map((project) => dispatch(project)));
    return c.body(null, 204);
  });
  return Object.assign(api, { close: () => cache?.close() });
}
