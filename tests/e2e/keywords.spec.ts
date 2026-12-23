import { expect, test } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fitsPhone } from "./traffic-fixtures.js";

const headers = { Origin: baseURL };

test("29 · Keyword research isolates projects and countries and requires a verified provider to spend", async ({
  browser,
  context,
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const stop = await startApi("e2e-keywords");
  const outsider = await browser.newContext({ baseURL });
  try {
    await withSession(context, async () => {
      async function create(path: string, data: object) {
        const response = await page.request.post(path, { headers, data });
        await expect(response).toBeOK();
        return response.json();
      }
      const spaces = "/api/v1/workspaces";
      const workspace = await create(spaces, { name: "Studio" });
      const projects = spaces + "/" + workspace.id + "/projects";
      const project = await create(projects, { name: "Dawn" });
      const api = projects + "/" + project.id;
      const endpoint = api + "/keywords";
      await create(api + "/domains", { url: "https://dawn.invalid/" });
      await expect(
        await page.request.patch(api + "/site-profile", {
          headers,
          data: {
            company: "Dawn",
            market: "India",
            language: "en",
            timeZone: "Asia/Kolkata",
            description: "Photo editors",
            exclusions: [],
            products: ["Dawn Photo Editor"],
            subdomains: [],
            reviewed: true,
          },
        }),
      ).toBeOK();
      await create(api + "/competitors", {
        name: "Helio",
        domains: ["helio.invalid"],
        aliases: [],
        exclusions: [],
        confirmed: true,
        evidence: "",
      });
      expect((await request.get(endpoint)).status()).toBe(401);
      expect((await page.request.get(endpoint + "?country=USA")).status()).toBe(
        400,
      );
      await withSession(outsider, async () => {
        const denied = await outsider.request.get(endpoint);
        expect(denied.status()).toBe(404);
        expect(await denied.text()).not.toContain("photo editor");
      });

      const report = async (country: string) => {
        const response = await page.request.get(
          endpoint + "?country=" + country,
        );
        await expect(response).toBeOK();
        return response.json();
      };
      const initial = await report("US");
      expect(initial).toMatchObject({
        country: "US",
        domain: "dawn.invalid",
        blocked: "connection",
        run: null,
        seeds: [
          { keyword: "photo editor", source: "Business profile", track: false },
          { keyword: "helio alternatives", source: "Competitor", track: false },
        ],
        keywords: [],
        cached: 0,
      });
      expect(initial.estimateMicros).toBeGreaterThan(0);
      const blocked = await page.request.post(endpoint, {
        headers,
        data: { country: "US", quote: initial.quote },
      });
      expect(blocked.status()).toBe(409);
      expect(await blocked.json()).toEqual({ code: "CONNECTION_UNAVAILABLE" });
      expect((await report("US")).run).toBeNull();

      await page.goto(
        "/content?workspace=" + workspace.id + "&project=" + project.id,
      );
      await page.getByRole("link", { name: "Keywords", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Keyword research" }),
      ).toBeVisible();
      await expect(
        page.getByText("photo editor", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("helio alternatives", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: /Review research|Use cached results/,
        }),
      ).toHaveCount(0);
      const country = page.getByRole("combobox", { name: "Country" });
      await expect(country).toContainText("United States");
      await country.click();
      await page.getByRole("option", { name: "India", exact: true }).click();
      await expect(page).toHaveURL(/country=IN/);
      await page.reload();
      await expect(country).toContainText("India");
      const india = await report("IN");
      expect(india.country).toBe("IN");
      expect(india.quote).not.toBe(initial.quote);
      await page.setViewportSize({ width: 390, height: 844 });
      await fitsPhone(page);
      await page.getByRole("link", { name: "Manage connections" }).click();
      await expect(page).toHaveURL(/view=providers&section=connections/);
    });
  } finally {
    await outsider.close();
    await stop();
  }
});
