import { publicationClient, publicationEvent } from "./events";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import {
  nativePageState,
  nativePageRequest,
  resourceId,
} from "@repo/contracts";
import {
  publicationStore,
  projectOpenAIKey,
  WorkspaceError,
  type Database,
} from "@repo/db";
import type { Identity } from "../google-routes";
import { json, id } from "../validation";

export function publicationRoutes(
  database: Database,
  vault: string | undefined,
) {
  const workflows = publicationClient(process.env);
  const routes = new Hono<{ Variables: Identity }>();
  const path = "/workspaces/:workspaceId/projects/:projectId/pages/:revisionId";
  routes.onError((err, c) => {
    if (err instanceof WorkspaceError)
      return c.json({ code: err.code }, err.status);
    if (err instanceof HTTPException) return err.getResponse();
    throw err;
  });
  function scope(actor: Identity["actor"], params: Record<string, string>) {
    const w = id(params.workspaceId ?? "", resourceId),
      p = id(params.projectId ?? "", resourceId);
    const store = publicationStore(
      database,
      actor,
      w,
      p,
      id(params.revisionId ?? "", resourceId),
      vault,
    );
    return { store, key: () => projectOpenAIKey(database, actor, w, p, vault) };
  }
  routes.get(path, async (c) => {
    const { store } = scope(c.var.actor, c.req.param());
    return c.json(nativePageState.parse(await store.get()));
  });
  routes.get(path + "/:size", async (c) => {
    const { store } = scope(c.var.actor, c.req.param());
    const size = c.req.param("size");
    if (size !== "desktop" && size !== "mobile") return c.notFound();
    return c.body(new Uint8Array(await store.image(size)), 200, {
      "Content-Type": "image/jpeg",
      "X-Content-Type-Options": "nosniff",
    });
  });
  routes.post(
    path,
    bodyLimit({ maxSize: 2048 }),
    json(nativePageRequest),
    async (c) => {
      const { store, key } = scope(c.var.actor, c.req.param());
      const { sha, mode, automatic } = c.req.valid("json");
      if (mode !== "off") {
        const state = await store.get();
        if (!state.owner) throw new WorkspaceError(403, "FORBIDDEN");
        if (sha !== state.sha) throw new WorkspaceError(409, "QUEUE_CHANGED");
        if (!automatic && mode === "pull_request" && !state.publish)
          throw new WorkspaceError(409, "REVIEW_REQUIRED");
        await key();
      }
      await store.enqueue(mode, automatic, sha);
      if (mode !== "off" && workflows)
        void workflows
          .send({ name: publicationEvent, data: {} })
          .catch(() =>
            console.warn(JSON.stringify({ event: "publication_wake_delayed" })),
          );
      return c.json(nativePageState.parse(await store.get()), 202);
    },
  );
  return routes;
}
