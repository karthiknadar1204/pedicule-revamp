import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { env } from "node:process";
import { URL, URLSearchParams } from "node:url";
import { expect, test } from "@playwright/test";
import { startApi, withSession } from "./api.js";

function seed(userId: string) {
  const data = execFileSync(
    "bun",
    [
      "--no-env-file",
      "tests/report-data.ts",
      userId,
      "single-miss",
      "2026-01-05",
    ],
    {
      cwd: new URL("../../packages/db/", import.meta.url),
      encoding: "utf8",
      env: {
        PATH: env.PATH,
        DATABASE_URL: env.DATABASE_URL,
        DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
      },
    },
  );
  return JSON.parse(data) as {
    workspaceId: string;
    projectId: string;
    otherId: string;
  };
}

test("22 · Grouped reports share a printable snapshot with CSV and personal preferences inherit across projects", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const stop = await startApi("e2e-notifications");
  try {
    await withSession(page.context(), async ({ user }) => {
      const { workspaceId, projectId, otherId } = seed(user.id);
      const scope = new URLSearchParams({
        workspace: workspaceId,
        project: projectId,
      });
      const link = (name: string) =>
        page.getByRole("link", { name, exact: true });
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const checkbox = (name: string) =>
        page.getByRole("checkbox", { name, exact: true });
      const question = "What software can reconcile transactions?";
      await page.goto("/home?" + scope);
      await link("Reports & alerts").click();
      await button("Refresh reports").click();
      const recent = page.getByRole("navigation", { name: "Recent reports" });
      await expect(recent.getByRole("link")).toHaveCount(4);
      await recent.getByText(question).click();
      const checks = page.getByRole("table", { name: "Report checks" });
      await expect(checks).toContainText(question);
      await expect(checks.getByText("Yes", { exact: true })).toHaveCount(2);
      const reportId = new URL(page.url()).searchParams.get("report");
      expect(reportId).toBeTruthy();
      const csv = link("Download CSV");
      const resource = await csv.getAttribute("href");
      expect(resource).toContain("/" + reportId + "/csv");
      const downloaded = page.waitForEvent("download");
      await csv.click();
      const file = await downloaded;
      const text = await readFile(await file.path(), "utf8");
      expect(text).toContain('"' + reportId + '"');
      expect(text).toContain(question);
      expect(text).toContain('"true","true"');
      const denied = await page.request.get(
        resource!.replace(projectId, otherId),
      );
      expect([403, 404]).toContain(denied.status());
      await page.emulateMedia({ media: "print" });
      await expect(recent).toBeHidden();
      await expect(checks).toContainText(question);
      await expect(checks.getByText("Yes", { exact: true })).toHaveCount(2);
      await expect(
        page.getByRole("heading", { name: "Accounting · Check report" }),
      ).toBeVisible();
      expect((await page.pdf()).byteLength).toBeGreaterThan(1000);
      await page.emulateMedia({ media: "screen" });
      await page.getByRole("link", { name: /^Alerts/ }).click();
      await expect(
        page.getByRole("heading", { name: "Performance" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Collection & access" }),
      ).toBeVisible();
      await link("Deliveries").click();
      await expect(
        page.getByRole("heading", { name: "Your delivery history" }),
      ).toBeVisible();
      await link("Settings").click();
      await link("Notifications").click();
      await expect(button("Connect Slack")).toHaveCount(0);
      await link("Workspace defaults").click();
      await expect(link("Workspace defaults")).toHaveAttribute(
        "aria-current",
        "page",
      );
      await checkbox("Email").check();
      await expect(checkbox("Email")).toBeChecked();
      await page.getByRole("combobox", { name: "Report frequency" }).click();
      await page.getByRole("option", { name: "Weekly digest" }).click();
      await checkbox("Quiet hours").check();
      await page.getByLabel("Starts at").fill("21:30");
      await page.getByLabel("Minimum decline in percentage points").fill("19");
      await button("Save preferences").click();
      await expect(page.getByText("Workspace defaults saved.")).toBeVisible();
      await link("This project").click();
      await expect(link("This project")).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(checkbox("Email")).toBeChecked();
      await expect(page.getByLabel("Starts at")).toHaveValue("21:30");
      await expect(
        page.getByLabel("Minimum decline in percentage points"),
      ).toHaveValue("19");
      await button("Turn off notifications").click();
      await expect(page.getByText("Notifications turned off.")).toBeVisible();
      await page.reload();
      await expect(checkbox("Email")).not.toBeChecked();
      await page.goto(
        "/reports?" +
          new URLSearchParams({
            workspace: workspaceId,
            project: otherId,
            tab: "preferences",
          }),
      );
      await expect(checkbox("Email")).toBeChecked();
      await page.goto("/reports?" + scope + "&tab=preferences");
      await button("Use workspace defaults").click();
      await expect(page.getByText("Using workspace defaults.")).toBeVisible();
      await expect(checkbox("Email")).toBeChecked();
      await page.setViewportSize({ width: 390, height: 844 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(390);
      await link("Reports").click();
      await expect(checks).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(390);
    });
  } finally {
    await stop();
  }
});
