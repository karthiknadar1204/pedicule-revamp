import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { env } from "node:process";
import { expect, test } from "@playwright/test";
import { startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

const hostname = "reports.invalid";
const ingest = "/api/ingest/site-events";
let stop: () => Promise<void>;

test.beforeAll(async () => {
  stop = await startApi("e2e-site-events", undefined, false, true);
});
test.afterAll(async () => {
  await stop();
});

test("18A–C · Verified sites can collect, retry and reconcile sanitized requests with citations and Google traffic", async ({
  page,
  context,
  request,
}, testInfo) => {
  test.setTimeout(90_000);
  await withSession(context, async ({ user }) => {
    const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const { workspaceId, projectId, api, sources } = project(user.id, day);
    const {
      snapshotId,
      from,
      to,
    }: { snapshotId: string; from: string; to: string } = fixture(
      "google-data",
      user.id,
      workspaceId,
      projectId,
      day,
    );
    const at = day + "T12:30:00.000Z";
    const crawler = {
      id: "request-001",
      at,
      path: "/accounting",
      status: 200,
      source: "GPTBot",
      kind: "crawler",
      confidence: "claimed",
    };
    const worker = {
      hostname,
      collection: "worker",
      events: [crawler],
      gaps: [{ id: "outage-001", at, reason: "offline", count: 2 }],
    };
    const send = (key: string, data: object) =>
      request.post(ingest, {
        headers: { Authorization: "Bearer " + key },
        data,
      });
    const dialog = page.getByRole("dialog");
    const click = (name: string) =>
      dialog.getByRole("button", { name, exact: true }).click();
    async function readKey() {
      const input = dialog.getByLabel("Ingestion key");
      await expect(input).toBeDisabled();
      await click("Show key");
      const key = await input.inputValue();
      expect(key).toMatch(/^ped_site_[A-Za-z0-9_-]{43}$/);
      await click("Continue to setup");
      await expect(input).toHaveCount(0);
      return key;
    }

    await page.goto(
      "/dashboard?workspace=" + workspaceId + "&project=" + projectId,
    );
    await page
      .getByRole("button", { name: "Manage traffic collection" })
      .click();
    await expect(
      dialog.getByRole("combobox", { name: "Domain" }),
    ).toContainText(hostname);
    await dialog.getByRole("combobox", { name: "Primary source" }).click();
    await page.getByRole("option", { name: "Cloudflare Worker" }).click();
    await click("Enable and issue key");
    const first = await readKey();
    const downloaded = page.waitForEvent("download");
    await dialog.getByRole("link", { name: "Download Worker" }).click();
    const script = testInfo.outputPath("worker.js");
    await (await downloaded).saveAs(script);
    expect((await request.post(ingest, { data: worker })).status()).toBe(401);
    expect((await send("ped_site_" + "x".repeat(43), worker)).status()).toBe(
      403,
    );
    expect(
      (await send(first, { ...worker, hostname: "other.invalid" })).status(),
    ).toBe(403);
    const tooLarge = await send(first, {
      ...worker,
      unexpected: "x".repeat(96 * 1024),
    });
    expect(tooLarge.status()).toBe(413);
    const delivered = await send(first, worker);
    await expect(delivered).toBeOK();
    expect(await delivered.json()).toEqual({
      accepted: 1,
      duplicates: 0,
      gaps: 1,
    });
    await click("Rotate key");
    await click("Confirm rotation");
    const rotated = await readKey();
    expect((await send(first, worker)).status()).toBe(403);
    expect(await (await send(rotated, worker)).json()).toEqual({
      accepted: 0,
      duplicates: 2,
      gaps: 0,
    });
    await click("Revoke key");
    await click("Confirm revocation");
    await expect(dialog).toContainText("Key revoked");
    expect((await send(rotated, worker)).status()).toBe(403);

    await page.setViewportSize({ width: 390, height: 844 });
    await dialog.getByRole("combobox", { name: "Primary source" }).click();
    await page.getByRole("option", { name: "Server logs" }).click();
    await click("Enable and issue key");
    const logKey = await readKey();
    await fitsPhone(page);
    const logs = { hostname, collection: "logs", gaps: [] };
    for (const event of [
      { ...crawler, confidence: "verified" },
      { ...crawler, path: "/users/private-name" },
      { ...crawler, path: "/accounting?token=private" },
      { ...crawler, ip: "192.0.2.123" },
    ]) {
      const invalid = await send(logKey, { ...logs, events: [event] });
      expect(invalid.status()).toBe(400);
    }
    const file = dialog.getByLabel("Normalized log file");
    await file.setInputFiles({
      name: "invalid.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          ...logs,
          events: [{ ...crawler, confidence: "verified" }],
        }),
      ),
    });
    await click("Import logs");
    await expect(dialog.getByRole("alert")).toContainText(
      "cannot verify crawler identities",
    );
    const raw = testInfo.outputPath("access.jsonl");
    writeFileSync(
      raw,
      [
        {
          id: "request-002",
          at,
          path: "/missing?token=private",
          status: 404,
          userAgent: "GPTBot/1.2",
          ip: "192.0.2.123",
        },
        {
          id: "request-003",
          at,
          path: "/accounting?utm_source=chatgpt&token=private",
          status: 200,
          userAgent: "Mozilla/5.0",
        },
      ]
        .map((row) => JSON.stringify(row))
        .join("\n"),
    );
    const normalized = execFileSync(
      "bun",
      ["--no-env-file", script, hostname, raw],
      { env: { PATH: env.PATH } },
    );
    expect(normalized.toString()).not.toMatch(
      /private|192\.0\.2\.123|userAgent|utm_source/,
    );
    const upload = {
      name: "events.json",
      mimeType: "application/json",
      buffer: normalized,
    };
    await file.setInputFiles(upload);
    await click("Import logs");
    await expect(dialog).toContainText("2 accepted · 0 duplicates · 0 gaps");
    await file.setInputFiles(upload);
    await click("Import logs");
    await expect(dialog).toContainText("0 accepted · 2 duplicates · 0 gaps");
    await click("Close");

    const report = await page.request.get(
      api + "/site-events/report?from=" + from + "&to=" + to + "&timeZone=UTC",
    );
    await expect(report).toBeOK();
    const results = await report.json();
    expect(results.rows).toHaveLength(3);
    expect(results.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "/accounting",
          status: 200,
          kind: "crawler",
          confidence: "claimed",
          count: 1,
        }),
        expect.objectContaining({
          path: "/missing",
          status: 404,
          kind: "crawler",
          confidence: "claimed",
          count: 1,
        }),
        expect.objectContaining({
          path: "/accounting",
          status: 200,
          source: "ChatGPT",
          kind: "referral",
          confidence: "observed",
          count: 1,
        }),
      ]),
    );
    expect(results.gaps).toEqual([
      { hostname, at, reason: "offline", count: 2 },
    ]);
    await page.goto(sources + "&view=traffic&snapshotId=" + snapshotId);
    const table = page.getByRole("table", { name: "Page performance" });
    const expected = [
      "5",
      "1",
      "0",
      "0",
      "1",
      "12",
      "120",
      "10%",
      "4.5",
      "8",
      "3",
      "1",
      "1",
    ];
    const accounting = table
      .getByRole("row")
      .filter({ hasText: hostname + "/accounting" })
      .getByRole("cell");
    await expect(accounting).toHaveText(expected);
    await expect(table).toContainText("Cited by GPT-5.4 nano + web");
    await fitsPhone(page);
    await page.getByRole("button", { name: "Request details" }).click();
    for (const text of [
      "GPTBot",
      "Claimed",
      "ChatGPT",
      "Observed",
      "/missing",
      "404",
      "Collector offline",
    ])
      await expect(dialog).toContainText(text);
    const filter = dialog.getByLabel("Filter requests");
    await filter.fill("404");
    const requests = dialog.getByRole("table", { name: "Site requests" });
    await expect(requests).toContainText(hostname + "/missing");
    await expect(requests).not.toContainText(hostname + "/accounting");
    await filter.fill("observed");
    await expect(requests).toContainText("ChatGPT");
    await expect(requests).not.toContainText("GPTBot");
    await fitsPhone(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(accounting).toHaveText(expected);
  });
});
