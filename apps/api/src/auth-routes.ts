import { mePath, type CurrentUser } from "@repo/contracts";
import { Hono } from "hono";
import type { createAuth } from "./auth";

export function authRoutes(auth: ReturnType<typeof createAuth>) {
  const routes = new Hono();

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

  routes.get(mePath, async (c) => {
    const session = await auth.api.getSession({
      headers: c.req.raw.headers,
      query: { disableRefresh: true },
    });
    if (!session) return c.json({ code: "UNAUTHORIZED" }, 401);
    const { id, name, email } = session.user;
    return c.json({ id, name, email } satisfies CurrentUser);
  });

  return routes;
}
