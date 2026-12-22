import {
  aliases,
  labelInput,
  questionEdit,
  questionImport,
  questionInput,
  resourceId,
  reviewInput,
  rivalInput,
  viewInput,
  type CurrentUser,
} from "@repo/contracts";
import { libraryService, type Database } from "@repo/db";
import { Hono } from "hono";
import { id, json } from "./validation";

export function libraryRoutes(database: Database) {
  type Variables = {
    actor: CurrentUser;
    workspaceId: string;
    library: ReturnType<typeof libraryService>;
  };
  const api = new Hono<{ Variables: Variables }>();
  api.use(async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set(
      "library",
      libraryService(database, c.var.actor, c.var.workspaceId, projectId),
    );
    return next();
  });

  api.get("/library", async (c) => c.json(await c.var.library.get()));
  api.get("/products", async (c) => c.json(await c.var.library.products()));
  api.patch("/products/:id", json(aliases), async (c) =>
    c.json(
      await c.var.library.saveProduct(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  for (const type of ["buyers", "topics"] as const) {
    api.get(`/${type}`, async (c) => c.json(await c.var.library[type]()));
    api.post(`/${type}`, json(labelInput), async (c) =>
      c.json(
        await c.var.library.saveLabel(type, null, c.req.valid("json")),
        201,
      ),
    );
    api.patch(`/${type}/:id`, json(labelInput), async (c) =>
      c.json(
        await c.var.library.saveLabel(
          type,
          id(c.req.param("id"), resourceId),
          c.req.valid("json"),
        ),
      ),
    );
  }
  api.get("/competitors", async (c) =>
    c.json(await c.var.library.competitors()),
  );
  api.post("/competitors", json(rivalInput), async (c) =>
    c.json(await c.var.library.saveRival(null, c.req.valid("json")), 201),
  );
  api.patch("/competitors/:id", json(rivalInput), async (c) =>
    c.json(
      await c.var.library.saveRival(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );

  api.get("/prompts", async (c) => c.json(await c.var.library.prompts()));
  api.post("/prompts", json(questionInput), async (c) =>
    c.json(await c.var.library.create(c.req.valid("json")), 201),
  );
  api.post("/prompts/import", json(questionImport), async (c) =>
    c.json(await c.var.library.importQuestions(c.req.valid("json").questions)),
  );
  api.post("/prompts/review", json(reviewInput), async (c) =>
    c.json(await c.var.library.review(c.req.valid("json"))),
  );
  api.patch("/prompts/:id", json(questionEdit), async (c) =>
    c.json(
      await c.var.library.edit(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.get("/prompts/:id/history", async (c) =>
    c.json(await c.var.library.history(id(c.req.param("id"), resourceId))),
  );

  api.get("/prompt-sets", async (c) => c.json(await c.var.library.sets()));
  api.post("/prompt-sets", async (c) =>
    c.json(await c.var.library.freeze(), 201),
  );
  api.get("/prompt-sets/:id", async (c) =>
    c.json(await c.var.library.getSet(id(c.req.param("id"), resourceId))),
  );

  api.get("/saved-views", async (c) => c.json(await c.var.library.views()));
  api.post("/saved-views", json(viewInput), async (c) =>
    c.json(await c.var.library.saveView(c.req.valid("json")), 201),
  );
  api.delete("/saved-views/:id", async (c) =>
    c.json(await c.var.library.deleteView(id(c.req.param("id"), resourceId))),
  );
  return api;
}
