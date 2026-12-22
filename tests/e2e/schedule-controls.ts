import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import { baseURL } from "./api.js";

const button = (parent: Page | Locator, name: string) =>
  parent.getByRole("button", { name, exact: true });

async function read(page: Page, path: string) {
  const response = await page.request.get(path);
  await expect(response).toBeOK();
  return response.json();
}

async function cancel(page: Page, label: string) {
  await button(page, label).click();
  const [response] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.request().method() === "POST" && res.url().includes("/cancel"),
    ),
    button(page, "Confirm cancellation").click(),
  ]);
  expect(response.ok()).toBe(true);
}

async function verifyCancellation(page: Page, path: string) {
  const progress = page.getByRole("region", { name: "Run progress" });
  await expect(progress).toContainText("4 planned");
  await expect(progress).toContainText("4 pending");
  await cancel(page, "Cancel this request");
  await expect(progress).toContainText("1 canceled");
  await expect(progress).toContainText("3 pending");
  expect(await read(page, path + "/progress")).toMatchObject({
    planned: 4,
    pending: 3,
    canceled: 1,
    spentMicros: 0,
    finishedAt: null,
  });
  await cancel(page, "Cancel check");
  await expect(progress).toContainText("4 canceled");
  await page.reload();
  await expect(progress).toContainText("0 pending");
  await expect(progress).toContainText("4 canceled");
  expect(await read(page, path + "/progress")).toMatchObject({
    planned: 4,
    pending: 0,
    answered: 0,
    noOverview: 0,
    failed: 0,
    skipped: 0,
    canceled: 4,
    unknown: 0,
    spentMicros: 0,
    finishedAt: expect.any(String),
  });
  const rows = await read(page, path + "/comparison");
  expect(rows).toHaveLength(4);
  for (const row of rows) {
    expect(row).toMatchObject({
      status: "canceled",
      outcome: "canceled",
      receiptId: null,
      answer: null,
    });
  }
}

async function verifyVolume(page: Page) {
  await button(page, "Schedules").click();
  await page.getByText("Preview four weeks", { exact: true }).click();
  await expect(page.getByText("3,680 requests", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "3,120 app observations across 4 weekly runs · 560 API requests across 28 daily runs",
    ),
  ).toBeVisible();
  await page.getByRole("spinbutton", { name: "Markets" }).fill("2");
  await expect(page.getByText("7,360 requests", { exact: true })).toBeVisible();
  await button(page, "Plan a check").click();
}

async function verifyMissingAccess(page: Page, api: string) {
  for (const name of ["GPT-5.4 nano", "India"]) {
    await page.getByRole("checkbox", { name, exact: true }).check();
  }
  const [response] = await Promise.all([
    page.waitForResponse(baseURL + api + "/quotes"),
    button(page, "Preview quote").click(),
  ]);
  expect(response.ok()).toBe(true);
  const quote = await response.json();
  const dialog = page.getByRole("dialog", { name: "Review quote" });
  await button(dialog, "Schedule").click();
  await expect(dialog).toContainText("28 runs over four weeks");
  await dialog.getByLabel("Cadence").selectOption("custom");
  await expect(dialog).toContainText("2 runs over four weeks");
  await dialog.getByLabel("Interval in days").fill("91");
  await expect(dialog).toContainText("1–90 whole days");
  await dialog.getByLabel("Interval in days").fill("3");
  await expect(dialog).toContainText("10 runs over four weeks");
  await dialog.getByLabel("Cadence").selectOption("weekly");
  await dialog.getByLabel("Day of week").selectOption("4");
  await dialog.getByLabel("Local time").fill("17:45");
  await dialog.getByLabel("Time zone").fill("Asia/Kolkata");
  await dialog.getByLabel("Missed runs").selectOption("skip");
  await expect(dialog).toContainText("4 runs over four weeks");
  await expect(dialog.getByText(/^Thu,.*5:45\s+PM\s+GMT\+5:30/)).toHaveCount(3);
  await expect(dialog.getByRole("alert")).toContainText("Verify your website");
  await expect(dialog.getByLabel("Approve recurring charges")).toBeDisabled();
  await expect(button(dialog, "Create schedule")).toBeDisabled();

  const denied = await page.request.post(api + "/schedules", {
    headers: { Origin: baseURL },
    data: {
      quoteId: quote.id,
      setVersion: quote.setVersion,
      capMicros: quote.cost.total,
      requestKey: randomUUID(),
      timing: {
        cadence: "weekly",
        time: "17:45",
        timeZone: "Asia/Kolkata",
        weekday: 4,
      },
      missed: "skip",
    },
  });
  expect(denied.status()).toBe(409);
  expect(await denied.json()).toMatchObject({ code: "MONITORING_REQUIRED" });
  expect(await read(page, api + "/schedules")).toEqual([]);
}

export async function verifyScheduleControls(
  page: Page,
  api: string,
  dashboard: string,
  checkPath: string,
) {
  await verifyCancellation(page, checkPath);
  await page.goto(dashboard + "&view=providers");
  await verifyVolume(page);
  await verifyMissingAccess(page, api);
  expect(await read(page, api + "/checks")).toHaveLength(4);
  expect(await read(page, api + "/budgets")).toContainEqual(
    expect.objectContaining({
      funding: "trial",
      heldUnits: 0,
      heldMicros: 0,
      spentUnits: 0,
      spentMicros: 0,
    }),
  );
}
