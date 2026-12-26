import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fixture, project, fitsPhone } from "./traffic-fixtures.js";

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-keywords", undefined, "google");
});
test.afterAll(async () => {
  await stop();
});

test("29B · Track Search Console queries, isolate markets and reject unsupported languages without provider spend", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, settings, api } = project(user.id);
    fixture("google-data", user.id, workspaceId, projectId);
    const url = settings.replace("&view=google", "&view=search");
    const nav = page.getByRole("navigation", { name: "Search views" });
    const country = page.getByLabel("Keyword country", { exact: true });
    const language = page.getByLabel("Keyword language", { exact: true });
    const drawer = page.getByRole("dialog");
    const submit = drawer.getByRole("button", {
      name: "Track keywords",
      exact: true,
    });
    const option = (name: string) =>
      page.getByRole("option", { name, exact: true });
    const tracked = page.getByRole("table", { name: "Tracked keywords" });
    const keyword = "accounting software";
    await page.goto(url);
    await nav.getByRole("link", { name: "Keywords" }).click();
    await expect(country).toContainText("India");
    await expect(language).toContainText("English");
    await page.getByRole("button", { name: keyword, exact: true }).click();
    await expect(drawer).toHaveAttribute("data-side", "right");
    const field = drawer.getByRole("textbox", {
      name: "Keywords, one per line",
    });
    await expect(field).toHaveValue(keyword);
    await field.fill("x".repeat(81));
    await expect(submit).toBeDisabled();
    await field.fill(keyword + "\nAccounting   software");
    await page.mouse.click(12, 200);
    await expect(drawer).toBeVisible();
    await submit.click();
    await expect(drawer).toBeHidden();
    await expect(tracked.getByRole("button", { name: keyword })).toHaveCount(1);
    await expect(tracked).toContainText("Not checked");
    await expect(
      page.getByRole("button", { name: "Check rankings" }),
    ).toBeDisabled();
    await page.reload();
    await expect(tracked).toContainText(keyword);

    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
    await country.click();
    await option("Canada").click();
    await expect(country).toContainText("Canada");
    await expect(
      page.getByText("No keywords tracked in this market."),
    ).toBeVisible();
    await language.click();
    await option("French").click();
    await expect(language).toContainText("French");
    await expect(page).toHaveURL(/keywordCountry=CA&keywordLanguage=fr/);
    await page
      .getByRole("button", { name: "Track keywords", exact: true })
      .click();
    await field.fill("logiciel de comptabilité");
    await submit.click();
    await expect(tracked).toContainText("logiciel de comptabilité");
    await fitsPhone(page);
    await language.click();
    await option("English").click();
    await expect(
      page.getByText("No keywords tracked in this market."),
    ).toBeVisible();
    await expect(language).toContainText("English");
    await page.goto(
      url + "&section=keywords&keywordCountry=IL&keywordLanguage=ar",
    );
    await expect(
      page.getByText(/Unsupported keyword country and language/),
    ).toBeVisible();
    const badMarket = await page.request.get(
      api + "/keywords?country=IL&language=ar",
    );
    expect(badMarket.status()).toBe(400);
    await page.getByRole("button", { name: "Use project market" }).click();
    await expect(country).toContainText("India");
    await tracked.getByRole("button", { name: keyword }).click();
    await expect(
      drawer.getByRole("button", { name: "Check rank" }),
    ).toBeDisabled();
    await drawer.getByRole("button", { name: "Stop tracking" }).click();
    await expect(
      page.getByText("No keywords tracked in this market."),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Activity" }).click();
    await expect(
      page.getByText("No DataForSEO requests in this market yet."),
    ).toBeVisible();
    await nav.getByRole("link", { name: "Search Console" }).click();
    await expect(
      nav.getByRole("link", { name: "Search Console" }),
    ).toHaveAttribute("aria-current", "page");
  });
});

test("29B · Competitor settings persist without a schedule and paid requests stay disabled without a provider", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { settings, api } = project(user.id);
    const url = settings.replace(
      "&view=google",
      "&view=search&section=keywords",
    );
    const drawer = page.getByRole("dialog");
    await page.goto(url);
    await page.getByRole("button", { name: "Schedule off" }).click();
    await drawer
      .getByRole("textbox", { name: "Competitor domains" })
      .fill("orbit.example\nORBIT.EXAMPLE");
    const schedule = drawer.getByRole("checkbox", {
      name: "Schedule paid checks",
    });
    const save = drawer.getByRole("button", { name: "Save settings" });
    await schedule.check();
    await expect(save).toBeDisabled();
    await schedule.uncheck();
    await save.click();
    await expect(drawer).toBeHidden();
    const dashboard = await page.request.get(api + "/keywords");
    await expect(dashboard).toBeOK();
    expect(await dashboard.json()).toMatchObject({
      schedule: { enabled: false, competitors: ["orbit.example"] },
      receipts: [],
    });

    await page.getByRole("button", { name: "Research", exact: true }).click();
    const type = drawer.getByLabel("Research type");
    await expect(type).toContainText("Google autocomplete");
    await drawer
      .getByRole("textbox", { name: "Keyword", exact: true })
      .fill("accounting");
    await drawer
      .getByRole("textbox", { name: /Modifiers/ })
      .fill("a,b,c,d,e,f,g,h,i");
    await expect(
      drawer.getByRole("button", { name: "Find phrases" }),
    ).toBeDisabled();
    await type.click();
    await page.getByRole("option", { name: "Keyword overview" }).click();
    await expect(
      drawer.getByRole("button", { name: "Review cost" }),
    ).toBeDisabled();
    await drawer.getByRole("button", { name: "Close" }).click();
    await page.getByRole("tab", { name: "Domain" }).click();
    await expect(
      page.getByRole("button", { name: "Check domain" }),
    ).toBeDisabled();
    const response = await page.request.post(api + "/keywords/quote", {
      headers: { Origin: baseURL },
      data: {
        country: "IN",
        language: "en",
        operation: "domain",
        limit: 100,
        depth: 10,
        keywords: [],
        fresh: false,
      },
    });
    expect(response.status()).toBe(409);
    expect(await response.json()).toMatchObject({ code: "SITE_UNVERIFIED" });
  });
});

test("29B · Confirmed rankings distinguish zero, missing data and first-page positions from deeper results", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, settings, api } = project(user.id);
    const headers = { Origin: baseURL };
    const key = await page.request.post(api + "/connections", {
      headers,
      data: {
        supplier: "dataforseo",
        key: "test@example.org:" + randomBytes(32).toString("base64url"),
      },
    });
    await expect(key).toBeOK();
    const { keywords } = fixture(
      "keyword-data",
      user.id,
      workspaceId,
      projectId,
      (await key.json()).id,
    );
    const market = { country: "IN", language: "en" };
    await expect(
      await page.request.post(api + "/keywords/track", {
        headers,
        data: { ...market, keywords, tracked: true },
      }),
    ).toBeOK();
    await expect(
      await page.request.post(api + "/keywords/schedule", {
        headers,
        data: { ...market, competitors: ["orbit.example"], enabled: false },
      }),
    ).toBeOK();
    await page.goto(
      settings.replace("&view=google", "&view=search&section=keywords"),
    );
    const table = page.getByRole("table", { name: "Tracked keywords" });
    await expect(table).toBeVisible();
    const topTen = page.getByText("In the top 10").locator("..");
    await expect(topTen.locator("strong")).toHaveText("1");
    await expect(topTen).toContainText("3 in the top 100");
    await expect(page.getByText("4 checked · 0 unchecked")).toBeVisible();
    await expect(
      page.getByText("Average position").locator(".."),
    ).toContainText("17.7");
    const column = (name: string) =>
      table.locator('td[data-label="' + name + '"]');
    await expect(column("Difficulty")).toHaveText(["0", "—", "—", "—"]);
    await expect(column("Position")).toHaveText(["10", "11", "32", ">100"]);
    await expect(column("7 days").first()).toContainText("Improved by 12");
    await expect(page.getByText(/\$0\.006 project total/)).toBeVisible();
    await table
      .getByRole("button", { name: "accounting software", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("row")).toHaveCount(3);
    await expect(
      dialog.getByRole("link", { name: "orbit.example" }),
    ).toHaveAttribute("href", "https://orbit.example/reviews");
    await expect(dialog.getByRole("link", { name: "Guide" })).toHaveAttribute(
      "href",
      "https://reports.invalid/guide",
    );
    await expect(dialog.getByText("Unsupported link")).toBeVisible();
    await expect(
      dialog.getByRole("link", { name: "Unsupported link" }),
    ).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
  });
});
