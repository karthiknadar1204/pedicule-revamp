import { mePath, type CurrentUser } from "@repo/contracts";
import type { Database } from "@repo/db";
import { Hono } from "hono";
import type { createAuth } from "./auth";
import { workspaceRoutes } from "./workspace-routes";

export function authRoutes(
  auth: ReturnType<typeof createAuth>,
  database: Database,
  vaultKey?: string,
  platformReady?: boolean,
) {
  const routes = new Hono<{ Variables: { actor: CurrentUser } }>();

  routes.use(async (c, next) => {
    await next();
    c.header("Cache-Control", "private, no-store");
    c.header("Vary", "Cookie", { append: true });
  });

  routes.all("/api/auth/*", (c) => {
    const { method, path, raw } = c.req;
    if (method === "GET" && path === "/api/auth/callback/google") {
      return auth.handler(raw);
    }
    if (
      method !== "POST" ||
      !["/api/auth/sign-in/social", "/api/auth/sign-out"].includes(path)
    ) {
      return c.notFound();
    }
    if (c.req.header("Origin") !== auth.options.baseURL) {
      return c.json({ code: "INVALID_ORIGIN" }, 403);
    }
    return auth.handler(raw);
  });

  routes.use("/api/v1/*", async (c, next) => {
    const session = await auth.api.getSession({
      headers: c.req.raw.headers,
      query: { disableRefresh: true },
    });
    if (!session) return c.json({ code: "UNAUTHORIZED" }, 401);
    if (!session.user.emailVerified)
      return c.json({ code: "UNVERIFIED_EMAIL" }, 403);
    const { method } = c.req;
    const write = method !== "GET" && method !== "HEAD";
    if (write && c.req.header("Origin") !== auth.options.baseURL) {
      return c.json({ code: "INVALID_ORIGIN" }, 403);
    }
    const mediaType = c.req
      .header("Content-Type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase();
    if (write && method !== "DELETE" && mediaType !== "application/json") {
      return c.json({ code: "JSON_REQUIRED" }, 415);
    }
    const { id, name, email } = session.user;
    c.set("actor", { id, name, email });
    return next();
  });

  routes.get(mePath, (c) => c.json(c.var.actor));
  return routes.route(
    "/api/v1",
    workspaceRoutes(database, vaultKey, platformReady === true),
  );
}
