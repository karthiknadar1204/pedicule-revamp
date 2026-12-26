import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { env } from "node:process";
import { URL, URLSearchParams } from "node:url";
import { expect, test } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";

const headers = { Origin: baseURL };
const guide = "https://magazine.invalid/guide";
const tools = "https://magazine.invalid/tools";
const own = "https://reports.invalid/accounting";
const competitor = "https://orbit.invalid/pricing";
const inspection = (url: string) => ({
  url,
  market: "India",
  requestKey: randomUUID(),
});

function fixture(userId: string, ...args: string[]) {
  return execFileSync(
    "bun",
    ["--no-env-file", "tests/report-data.ts", userId, "sources", ...args],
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
}

test("Sources ties each citation and review to project evidence, retains versions and compares passages", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(90000);
  const stop = await startApi("e2e-sources");
  try {
    await withSession(context, async ({ user }) => {
      const {
        workspaceId,
        projectId,
        otherId,
      }: { workspaceId: string; projectId: string; otherId: string } =
        JSON.parse(fixture(user.id));
      const workspace = "/api/v1/workspaces/" + workspaceId;
      const api = workspace + "/projects/" + projectId;
      async function get(path: string) {
        const result = await page.request.get(path);
        await expect(result).toBeOK();
        return result.json();
      }
      async function post(path: string, data: object, status: number) {
        const result = await page.request.post(path, { data, headers });
        expect(result.status(), await result.text()).toBe(status);
        return result.json();
      }
      const period = new URLSearchParams({
        from: "2026-01-02",
        to: "2026-01-04",
        timeZone: "UTC",
      });
      const { snapshotId } = await get(api + "/reports?" + period);
      const endpoint = api + "/reports/" + snapshotId + "/sources";
      const inspect = endpoint + "/inspect";
      const review = endpoint + "/review";
      const url =
        "/sources?" +
        new URLSearchParams({
          workspace: workspaceId,
          project: projectId,
          snapshotId,
        });
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const link = (name: string) =>
        page.getByRole("link", { name, exact: true });
      const table = (name: string) =>
        page.getByRole("table", { name, exact: true });
      const view = (name: string) =>
        page
          .getByRole("navigation", { name: "Source views" })
          .getByRole("link", { name, exact: true });
      const inventory = async (url: string) =>
        (await get(endpoint)).inventory.find(
          (p: { url: string }) => p.url === url,
        );
      const complete = async (url: string, example: string) => {
        const { id } = await post(inspect, inspection(url), 202);
        fixture(user.id, id, example);
        return id;
      };

      await test.step("The report is private to this project and viewers cannot inspect or review", async () => {
        expect(
          (
            await page.request.get(endpoint.replace(projectId, otherId))
          ).status(),
        ).toBe(404);
        const viewer = await browser.newContext({ baseURL });
        try {
          expect((await viewer.request.get(endpoint)).status()).toBe(401);
          await withSession(viewer, async ({ user: guest }) => {
            expect((await viewer.request.get(endpoint)).status()).toBe(404);
            const invite = await page.request.post(workspace + "/invitations", {
              headers,
              data: {
                email: guest.email,
                role: "viewer",
                projectIds: [projectId],
              },
            });
            await expect(invite).toBeOK();
            await expect(
              await viewer.request.post("/api/v1/invitations/accept", {
                headers,
                data: await invite.json(),
              }),
            ).toBeOK();
            await expect(await viewer.request.get(endpoint)).toBeOK();
            expect(
              (
                await viewer.request.post(inspect, {
                  headers,
                  data: inspection(guide),
                })
              ).status(),
            ).toBe(403);
            expect(
              (
                await viewer.request.post(review, {
                  headers,
                  data: {
                    versionId: randomUUID(),
                    decision: "unknown",
                    evidence: "No version.",
                  },
                })
              ).status(),
            ).toBe(403);
          });
        } finally {
          await viewer.close();
        }
      });

      await test.step("16A. Trace two articles to one answer, filter, save and export a view", async () => {
        const { report } = await get(endpoint);
        expect(report.citations).toHaveLength(4);
        expect(
          report.citations.map((c: { page: string }) => c.page).sort(),
        ).toEqual([guide, tools, own, competitor].sort());
        expect(
          report.citations.find((c: { page: string }) => c.page === guide),
        ).toMatchObject({
          rivals: ["Orbit"],
          mentioned: false,
          market: "India",
          analysisRevision: 1,
        });
        await page.goto(url);
        const domain = table("Cited domains")
          .getByRole("row")
          .filter({ hasText: "magazine.invalid" });
        await expect(domain.getByRole("cell")).toHaveText([
          "2",
          "1",
          "1",
          "0%",
          "2026-01-02",
        ]);
        await domain.getByRole("link").click();
        const pages = table("Cited pages");
        await expect(pages.getByRole("rowheader")).toHaveCount(2);
        await page
          .getByRole("searchbox", { name: "Search sources" })
          .fill("guide");
        await button("Source filters").click();
        await page
          .getByLabel("Competitor", { exact: true })
          .selectOption("Orbit");
        await button("Apply").click();
        await expect(pages.getByRole("rowheader")).toHaveCount(1);
        await button("Saved views").click();
        await page.getByLabel("View name").fill("Freelancer guides");
        await button("Save").click();
        await expect
          .poll(() => get(api + "/reports/views"))
          .toMatchObject([
            {
              name: "Freelancer guides",
              page: "sources",
              view: "pages",
              q: "guide",
              rival: "Orbit",
              domain: "magazine.invalid",
            },
          ]);
        const download = page.waitForEvent("download");
        await button("Export CSV").click();
        const csv = await readFile(await (await download).path(), "utf8");
        expect(csv).toContain(guide);
        expect(csv).not.toContain(tools);
        await pages.getByRole("link").click();
        const sheet = page.getByRole("dialog");
        await expect(sheet).toHaveCSS("right", "0px");
        await expect(sheet).toBeInViewport({ ratio: 1 });
        expect((await sheet.boundingBox())!.x).toBeGreaterThan(12);
        await page.mouse.click(12, 135);
        await expect(
          sheet.getByRole("heading", { name: "Citing answers" }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(sheet).toBeHidden();
        await expect(page).not.toHaveURL(/article=/);
        await expect(
          page.getByRole("searchbox", { name: "Search sources" }),
        ).toHaveValue("guide");
        await expect(pages.getByRole("rowheader")).toHaveCount(1);
        await pages.getByRole("link").click();
        await expect(link("Original citation")).toHaveAttribute(
          "href",
          guide + "?utm_source=chatgpt#top",
        );
        await link("Which accounting tools suit freelancers?").click();
        await expect(
          page
            .getByText("Orbit offers bookkeeping for freelancers.", {
              exact: true,
            })
            .first(),
        ).toBeVisible();
        await link("Back to sources").click();
        await expect(link("Original citation")).toBeVisible();
        await link("Back to sources").click();
        await view("Opportunities").click();
        await expect(table("Opportunities").getByRole("rowheader")).toHaveCount(
          2,
        );
        await view("Owned pages").click();
        await expect(table("Owned pages")).toContainText(
          "reports.invalid/archive",
        );
      });

      await test.step("16B. Inspections require inventoried pages and reviews require saved evidence", async () => {
        await post(
          inspect,
          inspection("https://uncited.invalid/promotion"),
          404,
        );
        await post(inspect, { ...inspection(guide), market: "Canada" }, 400);
        const request = inspection(guide);
        const { id } = await post(inspect, request, 202);
        expect((await post(inspect, request, 202)).id).toBe(id);
        await post(inspect, inspection(guide), 409);
        fixture(user.id, id, "alias");
        await post(
          review,
          {
            versionId: id,
            decision: "correction",
            evidence: "Made up passage",
          },
          400,
        );
        await post(
          review,
          {
            versionId: id,
            decision: "verified_omission",
            evidence: "No product",
          },
          400,
        );
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(
          url + "&view=pages&article=" + encodeURIComponent(guide),
        );
        const sheet = page.getByRole("dialog");
        await expect(sheet).toHaveCSS("width", "390px");
        await expect(
          sheet.getByText("Correction needed", { exact: true }).first(),
        ).toBeVisible();
        await page.getByText("Review article", { exact: true }).click();
        await page
          .getByRole("textbox", { name: "Evidence", exact: true })
          .fill("OldLedger offers tools for freelancers.");
        const response = page.waitForResponse(
          (r) => r.url().endsWith(review) && r.request().method() === "POST",
        );
        await button("Save review").click();
        expect((await response).status()).toBe(201);
        await expect(sheet.getByText("Review saved.")).toBeVisible();
        const close = sheet.getByRole("button", { name: "Close" });
        await expect(close).toBeInViewport();
        await close.click();
        await expect(sheet).toBeHidden();
        await expect(table("Cited pages")).toBeVisible();
        expect((await inventory(guide)).reviews).toMatchObject([
          { versionId: id, decision: "correction", actorName: user.name },
        ]);
        const omitted = await complete(tools, "omission");
        await post(
          review,
          {
            versionId: omitted,
            decision: "verified_omission",
            evidence: "Only generic bookkeeping tools.",
          },
          201,
        );
      });

      await test.step("16C. Preserve the first canonical URL, inspect the redirect and compare by market", async () => {
        const original = await complete(own, "owned");
        const moved = await complete(own, "moved");
        const rival = await complete(competitor, "rival");
        const next = "https://reports.invalid/new-guide";
        const { versions } = await inventory(own);
        expect(versions).toMatchObject([
          {
            id: moved,
            audit: {
              canonicalUrl: next,
              redirects: [{ from: own, to: next, status: 301 }],
            },
          },
          { id: original, audit: { canonicalUrl: own, redirects: [] } },
        ]);
        expect(versions[0].audit.fingerprint).not.toBe(
          versions[1].audit.fingerprint,
        );
        expect((await inventory(next)).origins).toContain("Redirect");
        expect(
          (await inventory("https://reports.invalid/support")).origins,
        ).toContain("Internal link");
        expect(
          (await inventory("https://reports.invalid/help")).origins,
        ).toContain("Sitemap");
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.goto(url + "&view=compare");
        await expect(page.getByLabel("Comparison market")).toHaveValue("India");
        await expect(page.getByLabel("Competitor page version")).toHaveValue(
          rival,
        );
        await expect(page.getByLabel("Owned page version")).toHaveValue(moved);
        await page.getByLabel("Owned page version").selectOption(original);
        await expect(
          page.getByText(versions[1].audit.excerpt, { exact: true }),
        ).toBeVisible();
        await link("View inspection").first().click();
        await expect(page.getByText(/Earlier version/)).toBeVisible();
      });
    });
  } finally {
    await stop();
  }
});
