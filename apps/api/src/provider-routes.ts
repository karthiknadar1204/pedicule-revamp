import {
  budgetInput,
  connectionInput,
  marketInput,
  quoteInput,
  reserveInput,
  resourceId,
  rotateInput,
  versionInput,
  type CurrentUser,
} from "@repo/contracts";
import { spendingService, type Database } from "@repo/db";
import { Hono } from "hono";
import { id, json } from "./validation";

export function providerRoutes(
  database: Database,
  vaultKey: string | undefined,
) {
  type Variables = {
    actor: CurrentUser;
    workspaceId: string;
    spending: ReturnType<typeof spendingService>;
  };
  const api = new Hono<{ Variables: Variables }>();
  api.use(async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set(
      "spending",
      spendingService(
        database,
        c.var.actor,
        c.var.workspaceId,
        projectId,
        vaultKey,
      ),
    );
    return next();
  });
  api.get("/providers", async (c) => c.json(await c.var.spending.get()));
  api.get("/targets", async (c) => c.json(await c.var.spending.targets()));
  api.patch("/targets/:id", json(marketInput), async (c) =>
    c.json(await c.var.spending.market(c.req.param("id"), c.req.valid("json"))),
  );
  api.get("/connections", async (c) =>
    c.json(await c.var.spending.credentials.list()),
  );
  api.post("/connections", json(connectionInput), async (c) =>
    c.json(await c.var.spending.credentials.add(c.req.valid("json")), 201),
  );
  api.patch("/connections/:id", json(rotateInput), async (c) =>
    c.json(
      await c.var.spending.credentials.rotate(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.post("/connections/:id/verify", json(versionInput), async (c) =>
    c.json(
      await c.var.spending.credentials.verify(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.post("/connections/:id/revoke", json(versionInput), async (c) =>
    c.json(
      await c.var.spending.credentials.revoke(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.get("/budgets", async (c) => c.json(await c.var.spending.budgets()));
  api.patch("/budgets", json(budgetInput), async (c) =>
    c.json(await c.var.spending.budget(c.req.valid("json"))),
  );
  api.post("/quotes", json(quoteInput), async (c) =>
    c.json(await c.var.spending.preview(c.req.valid("json")), 201),
  );
  api.get("/quotes/:id", async (c) =>
    c.json(await c.var.spending.quote(id(c.req.param("id"), resourceId))),
  );
  api.post("/quotes/:id/reserve", json(reserveInput), async (c) =>
    c.json(
      await c.var.spending.reserve(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
      201,
    ),
  );
  api.post("/holds/:id/release", async (c) =>
    c.json(await c.var.spending.release(id(c.req.param("id"), resourceId))),
  );
  return api;
}
