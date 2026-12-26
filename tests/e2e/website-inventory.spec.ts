import { expect, test } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fixture, fitsPhone, project } from "./traffic-fixtures.js";

test("a verified project can keep owner-supplied business details when scanning is offline", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  const stop = await startApi("e2e-website-inventory");
  try {
    await withSession(context, async ({ user }) => {
      const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const { workspaceId, projectId, api } = project(user.id, day);
      fixture("google-data", user.id, workspaceId, projectId, day);
      const path = api + "/inventory";
      const brand =
        "/dashboard?workspace=" + workspaceId + "&project=" + projectId;
      const report = page.getByRole("region", { name: "Website intelligence" });
      const editor = page.getByRole("dialog", { name: "Business profile" });
      const reportUrl = baseURL + brand + "&report=website&tab=";
      const writes: string[] = [];
      page.on("request", (request) => {
        if (
          request.method() !== "GET" &&
          request.url().startsWith(baseURL + path)
        )
          writes.push(request.method() + " " + request.url());
      });
      await page.goto(brand);
      await expect(report.getByText(/Website scans are off/)).toBeVisible();
      await expect(
        report.getByRole("button", { name: "Scan website" }),
      ).toBeDisabled();
      await report.getByRole("button", { name: "Describe business" }).click();
      await editor.getByLabel("Business name").fill("Willow Workshop");
      await editor
        .getByLabel("Business summary")
        .fill("Furniture made to order.");
      await editor.getByLabel("Categories").fill("Furniture\nWoodworking");
      await editor.getByText("More business details").click();
      await editor.getByLabel("Audience").fill("Interior designers");
      await page.mouse.click(12, 200);
      await expect(editor).toBeVisible();
      await editor
        .getByRole("button", { name: "Save business profile" })
        .click();
      await expect(editor).toBeHidden();
      await expect(
        page
          .getByRole("region", { name: "Website", exact: true })
          .getByText("Furniture made to order.", { exact: true }),
      ).toBeVisible();
      const profile = await page.request.get(api + "/site-profile");
      await expect(profile).toBeOK();
      expect((await profile.json()).profile).toMatchObject({
        company: "Willow Workshop",
        description: "Furniture made to order.",
      });
      const original = await page.request.get(path);
      await expect(original).toBeOK();
      expect(await original.json()).toMatchObject({
        service: "disabled",
        inventory: {
          profileLocked: true,
          profile: {
            name: "Willow Workshop",
            categories: ["Furniture", "Woodworking"],
            audience: "Interior designers",
            claims: [],
          },
        },
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await report.getByRole("link", { name: "View report" }).click();
      await expect(page).toHaveURL(reportUrl + "business");
      await expect(
        report.getByRole("heading", { level: 1, name: "Website intelligence" }),
      ).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByText("Project preferences")).toHaveCount(0);
      await expect(report.getByText("Owner edited")).toBeVisible();
      await expect(report.getByText("Interior designers")).toBeVisible();
      await expect(report.getByRole("tab", { name: "Pages" })).toBeDisabled();
      await expect(report.getByRole("tab", { name: "Style" })).toBeDisabled();
      await report.getByRole("tab", { name: "Coverage" }).click();
      await expect(page).toHaveURL(reportUrl + "coverage");
      await page.reload();
      await expect(report.getByText("Latest scan")).toBeVisible();
      await expect(
        report.getByRole("tab", { name: "Coverage" }),
      ).toHaveAttribute("aria-selected", "true");
      await page.goBack();
      await expect(page).toHaveURL(baseURL + brand);
      await page.goForward();
      await expect(report.getByText("Latest scan")).toBeVisible();
      await report.getByRole("tab", { name: "Business" }).click();
      await report
        .getByRole("button", { name: "Edit business profile" })
        .click();
      await expect(editor.getByLabel("Business name")).toHaveValue(
        "Willow Workshop",
      );
      await expect(page.getByRole("dialog")).toHaveCount(1);
      await editor.getByLabel("Business name").fill("Unsaved name");
      await editor.getByRole("button", { name: "Cancel edits" }).click();
      await expect(editor).toBeHidden();
      await expect(report.getByText("Interior designers")).toBeVisible();
      await fitsPhone(page);
      await page.getByRole("link", { name: "Back to project" }).click();
      await expect(page).toHaveURL(baseURL + brand);
      await expect(
        report.getByRole("link", { name: "View report" }),
      ).toBeVisible();
      await page.goto(reportUrl + "pages");
      await expect(
        report.getByRole("tab", { name: "Business" }),
      ).toHaveAttribute("aria-selected", "true");
      await expect(report.getByText("Interior designers")).toBeVisible();
      expect(writes).toEqual(["PATCH " + baseURL + path + "/profile"]);
    });
  } finally {
    await stop();
  }
});
