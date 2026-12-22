import { expect, test } from "@playwright/test";

for (const width of [390, 1440]) {
  test(`the sample report is interactive at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toBeInViewport();
    const report = page.getByRole("region", { name: "Visibility overview" });
    await expect(report.getByText("Sample data")).toBeVisible();
    const date = report.getByRole("slider");
    await expect(date).toHaveAttribute("aria-valuetext", "May 31, 74%");
    await report.getByRole("button", { name: "Citations" }).click();
    await expect(date).toHaveAttribute("aria-valuetext", "May 31, 54%");
    await date.press("Home");
    await expect(date).toHaveAttribute("aria-valuetext", "May 1, 24%");
    await expect(report.getByText("31%", { exact: true })).toBeVisible();
    await page.getByText("How is a citation different?").click();
    await expect(page.getByText(/A citation means/)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "System status" }),
    ).toHaveAttribute("href", "/status");
  });
}
