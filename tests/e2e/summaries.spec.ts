import { URL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { baseURL, startApi, startWorker, withSession } from "./api.js";

const headers = { Origin: baseURL };
const revision = "e2e-summaries";

async function submit(page: Page) {
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Project name").fill("Harbor");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.getByRole("link", { name: "Harbor", exact: true }).click();
  await page.getByLabel("Project name").fill("Harbor Studio");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Changes saved.");
  await page.getByLabel("Scheduled work").check();
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByRole("status")).toHaveText("Schedule saved.");
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/summaries"),
    ),
    page.getByRole("button", { name: "Generate summary" }).click(),
  ]);
  expect(response.status()).toBe(202);
  const { id, status } = await response.json();
  expect(status).toBe("queued");
  await expect(page.getByText(/Summary queued/)).toBeVisible();
  const url = new URL(page.url());
  return {
    project: url.pathname + url.search,
    path: new URL(response.url()).pathname,
    data: response.request().postDataJSON(),
    task: "/api/v1/tasks/" + id,
    id,
  };
}

test("one project summary survives a closed browser and rejects conflicting input", async ({
  browser,
  context,
  request,
}) => {
  test.setTimeout(60_000);
  const first = await browser.newContext({ baseURL });
  const stopApi = await startApi(revision);
  try {
    await withSession(first, async ({ cookies }) => {
      const { project, path, data, task, id } = await submit(
        await first.newPage(),
      );
      const replay = await first.request.post(path, { headers, data });
      expect(replay.status()).toBe(202);
      expect(await replay.json()).toMatchObject({ id });
      const conflict = await first.request.post(path, {
        headers,
        data: { ...data, period: "30d" },
      });
      expect(conflict.status()).toBe(409);
      await first.close();

      expect((await request.get("/api/health/ready")).status()).toBe(200);
      const stopWorker = await startWorker(revision);
      try {
        expect((await request.get(task)).status()).toBe(401);
        await withSession(context, async () => {
          expect((await context.request.get(task)).status()).toBe(404);
          expect(
            (await context.request.delete(task, { headers })).status(),
          ).toBe(404);
          expect((await context.request.get(path)).status()).toBe(404);
        });
        await context.addCookies(cookies);
        const result = { events: 3, renames: 1, scheduleChanges: 1 };
        await expect
          .poll(async () => (await context.request.get(task)).json(), {
            timeout: 20000,
          })
          .toMatchObject({ id, status: "completed", attempts: 1, result });
        const page = await context.newPage();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(project);
        const section = page.getByRole("region", { name: "Project summary" });
        await expect(section.locator("dd")).toHaveText(["3", "1", "1"]);
        const bounds = await section.boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
        const repeated = await context.request.post(path, { headers, data });
        expect(await repeated.json()).toMatchObject({
          id,
          status: "completed",
          attempts: 1,
          result,
        });
        await section.getByLabel("Summary period").selectOption("30d");
        await section.getByRole("button", { name: "Generate summary" }).click();
        await expect(section.getByText(/Last 30 days · Generated/)).toBeVisible(
          { timeout: 20000 },
        );
      } finally {
        await stopWorker();
      }
    });
  } finally {
    await first.close();
    await stopApi();
  }
});

test("a queued summary can be cancelled after reloading the project", async ({
  page,
}) => {
  const stopApi = await startApi(revision);
  try {
    await withSession(page.context(), async () => {
      const { task } = await submit(page);
      await page.reload();
      await page.getByRole("button", { name: "Cancel summary" }).click();
      await expect(page.getByText("Summary cancelled.")).toBeVisible();
      expect(await (await page.request.get(task)).json()).toMatchObject({
        status: "cancelled",
        attempts: 0,
        result: null,
      });
    });
  } finally {
    await stopApi();
  }
});
