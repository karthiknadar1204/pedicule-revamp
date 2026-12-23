import { env } from "node:process";
import { URL } from "node:url";
import {
  expect,
  test as base,
  type Locator,
  type Page,
} from "@playwright/test";
import { baseURL, startApi, startWorker, withSession } from "./api.js";

const test = base.extend<{ owner: Page }>({
  owner: async ({ page, request }, use) => {
    const revision = "e2e-website";
    const stopApi = await startApi(revision);
    try {
      await expect(await request.get("/api/health/ready")).toBeOK();
      const stopWorker = await startWorker(revision);
      try {
        await withSession(page.context(), () => use(page));
      } finally {
        await stopWorker();
      }
    } finally {
      await stopApi();
    }
  },
});

const button = (root: Page | Locator, name: string) =>
  root.getByRole("button", { name, exact: true });

async function addWebsite(page: Page, project: string, url: string) {
  await page.goto("/dashboard");
  await button(page, "New project").click();
  await page.getByLabel("Project name").fill(project);
  await button(page, "Create project").click();
  await page.getByRole("link", { name: project, exact: true }).click();
  const site = page.getByRole("region", { name: "Website", exact: true });
  await site.getByLabel("Website URL").fill(url);
  const params = new URL(page.url()).searchParams;
  const path = `/api/v1/workspaces/${params.get("workspace")}/projects/${params.get("project")}`;
  await button(site, "Add website").click();
  async function state() {
    const response = await page.request.get(path + "/site-profile");
    await expect(response).toBeOK();
    return response.json();
  }
  async function refresh() {
    const before = await state();
    await button(site, "Refresh preview").click();
    await expect
      .poll(
        async () => {
          const current = await state();
          return (
            !current.reading &&
            current.readAt !== before.readAt &&
            current.read?.status
          );
        },
        { timeout: 40000 },
      )
      .toBe(before.read.status);
    await page.reload();
  }
  return { path, site, state, refresh };
}

test("an unreadable site can be reviewed manually and resumed after a reload", async ({
  owner,
}) => {
  test.setTimeout(60_000);
  const host = "website-fixture.invalid";
  const { site, state, refresh } = await addWebsite(
    owner,
    "Studio",
    "HTTPS://WEBSITE-FIXTURE.INVALID/",
  );
  await expect(site.getByLabel("Company name")).toBeVisible();
  await expect(button(site, "DNS TXT")).not.toBeVisible();
  await expect(site.getByLabel("Brand aliases")).not.toBeVisible();
  await expect(site.getByText("Website unreadable")).toBeVisible({
    timeout: 25000,
  });
  await expect(
    site.getByText("We could not reach this website."),
  ).toBeVisible();
  expect(await state()).toMatchObject({
    hostname: host,
    monitoringAllowed: false,
    read: { status: "unreadable" },
  });
  await site.getByLabel("Company name").fill("North Studio");
  await site.getByText("Brand and website rules", { exact: true }).click();
  await site.getByLabel("Brand aliases").fill("NorthStudio");
  await site.getByLabel("Ignored phrases").fill("North Studio Gallery");
  await site.getByLabel("Market").fill("India");
  await site.getByLabel("Language").fill("en");
  await site.getByLabel("Time zone").fill("Asia/Kolkata");
  await site.getByLabel("Owned subdomains").fill("docs." + host);
  await site.getByLabel("Exclusions").fill("/internal");
  await site.getByLabel("Product 1", { exact: true }).fill("Analytics");
  await button(site, "Add product").click();
  await site.getByLabel("Product 2", { exact: true }).fill("Reports");
  await button(site, "Save draft").click();
  await expect(site.getByText("Draft saved.")).toBeVisible();
  await owner.reload();
  await expect(site.getByLabel("Company name")).toHaveValue("North Studio");
  await site.getByText("Brand and website rules", { exact: true }).click();
  await expect(site.getByLabel("Brand aliases")).toHaveValue("NorthStudio");
  await expect(site.getByLabel("Ignored phrases")).toHaveValue(
    "North Studio Gallery",
  );
  await expect(site.getByLabel("Product 2", { exact: true })).toHaveValue(
    "Reports",
  );
  expect((await state()).profile.reviewed).toBe(false);
  await refresh();
  await expect(site.getByLabel("Company name")).toHaveValue("North Studio");
  await button(site, "Finish setup").click();
  await expect(
    site.getByRole("heading", { name: "Site profile" }),
  ).toBeVisible();
  expect(await state()).toMatchObject({
    profile: {
      company: "North Studio",
      language: "en",
      timeZone: "Asia/Kolkata",
      market: "India",
      products: ["Analytics", "Reports"],
      exclusions: ["/internal"],
      subdomains: ["docs." + host],
      reviewed: true,
    },
    monitoringAllowed: false,
  });
  await expect(button(site, "Refresh preview")).not.toBeVisible();
  await site.getByText("Website preview", { exact: true }).click();
  await expect(button(site, "Refresh preview")).toBeVisible();
  await button(site, "Edit profile").click();
  await site.getByLabel("Company name").fill("Unpublished change");
  await button(site, "Cancel edits").click();
  await expect(site.getByText("North Studio", { exact: true })).toBeVisible();
  await site.getByRole("link", { name: "Buyer questions" }).click();
  await expect(owner).toHaveURL(/view=library/);
});

test("25 · a reviewed profile still requires domain verification to crawl", async ({
  owner,
}) => {
  const host = "website-fixture.invalid";
  const { site, path } = await addWebsite(
    owner,
    "Crawl access",
    "https://" + host,
  );
  await site.getByLabel("Company name").fill("Studio");
  await site.getByLabel("Market").fill("India");
  await site.getByLabel("Language").fill("en");
  await site.getByText("Brand and website rules", { exact: true }).click();
  await site.getByLabel("Owned subdomains").fill("docs." + host);
  await button(site, "Finish setup").click();
  await expect(
    site.getByRole("heading", { name: "Site profile" }),
  ).toBeVisible();
  await expect(
    site.getByRole("heading", { name: "Website intelligence" }),
  ).toBeVisible();
  await expect(
    site.getByText("Verify ownership to crawl this website."),
  ).toBeVisible();
  await expect(
    site.getByRole("button", { name: /crawl website/i }),
  ).toHaveCount(0);
  await site.getByText("Verify ownership", { exact: true }).click();
  const domain = site.getByRole("combobox", { name: "Domain" });
  await domain.click();
  await owner
    .getByRole("option", { name: "docs." + host + " · Unverified" })
    .click();
  await expect(domain).toContainText("docs." + host);

  const endpoint = path + "/site/crawl";
  const denied = await owner.request.post(endpoint, {
    headers: { Origin: baseURL },
    data: {},
  });
  expect(denied.status()).toBe(409);
  expect(await denied.json()).toMatchObject({ code: "DOMAIN_UNVERIFIED" });
  const preview = new URL(owner.url()).searchParams;
  preview.set("page", "https://" + host + "/");
  expect((await owner.request.get("/page-preview?" + preview)).status()).toBe(
    404,
  );
  const report = await owner.request.get(endpoint);
  await expect(report).toBeOK();
  expect(await report.json()).toMatchObject({
    status: "idle",
    processed: 0,
    pending: 0,
    pages: [],
  });
});

test("a second project requires confirmation and its own proof for the same hostname", async ({
  owner,
}) => {
  const host = "website-fixture.invalid";
  test.setTimeout(60_000);
  await owner.setViewportSize({ width: 390, height: 844 });
  const first = await addWebsite(owner, "Original", "https://" + host);
  const original = owner.url();
  await first.site.getByLabel("Company name").fill("Draft company");
  await first.site.getByText("Verify ownership", { exact: true }).click();
  await button(first.site, "DNS TXT").click();
  await expect(first.site.locator("code")).toContainText(["_pedicule." + host]);
  const dns = (await first.state()).domains[0].challenge;
  expect(dns.method).toBe("dns");
  await button(first.site, "Check verification").click();
  await expect(first.site.getByRole("alert")).toContainText(
    /Monitoring is paused\. We could not (find the correct proof|reach the verification service)/,
    { timeout: 20000 },
  );
  expect((await first.state()).monitoringAllowed).toBe(false);
  await button(first.site, "HTTPS file").click();
  await expect(first.site.locator("code")).toContainText([
    "/.well-known/pedicule-verification.txt",
  ]);
  await expect(first.site.getByLabel("Company name")).toHaveValue(
    "Draft company",
  );
  const file = (await first.state()).domains[0].challenge;
  expect(file.method).toBe("file");
  expect(file.value).not.toBe(dns.value);
  const bounds = await first.site.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  const other = await addWebsite(
    owner,
    "Separate",
    "https://" + host + "/pricing",
  );
  const existing = other.site.getByRole("link", {
    name: "Open existing project",
  });
  await expect(existing).toBeVisible();
  expect(new URL((await existing.getAttribute("href"))!, baseURL).href).toBe(
    original,
  );
  expect(await other.state()).toBeNull();
  await button(other.site, "Use separate project").click();
  await expect(
    other.site.getByText("Verify ownership", { exact: true }),
  ).toBeVisible();
  const wrongProject = await owner.request.post(
    `${other.path}/verification-challenges/${file.id}/check`,
    { headers: { Origin: baseURL }, data: {} },
  );
  expect(wrongProject.status()).toBe(404);
  expect(await other.state()).toMatchObject({
    domains: [{ hostname: host, status: "unverified", challenge: null }],
    monitoringAllowed: false,
  });
});

if (env.LIVE_SITE_TEST === "1") {
  test("an edited company name survives a second read of the live site", async ({
    owner,
  }) => {
    test.setTimeout(120_000);
    const { site, state, refresh } = await addWebsite(
      owner,
      "Live preview",
      "https://justanothershittyidea.in/",
    );
    await expect.poll(state, { timeout: 40000 }).toMatchObject({
      reading: false,
      read: {
        status: "redirected",
        name: expect.stringMatching(/\S/),
        fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    });
    const first = await state();
    expect(new URL(first.read.finalUrl).hostname).toBe(
      "www.justanothershittyidea.in",
    );
    await expect(site.getByText("Website redirected")).toBeVisible();
    await site.getByText("Page details", { exact: true }).click();
    await expect(
      site
        .locator("details")
        .getByText(first.read.description, { exact: true }),
    ).toBeVisible();
    const company = site.getByLabel("Company name");
    await expect(company).toHaveValue(first.read.name);
    await company.fill("Edited company name");
    await button(site, "Save draft").click();
    await expect(site.getByText("Draft saved.")).toBeVisible();
    await owner.reload();
    await expect(company).toHaveValue("Edited company name");
    await refresh();
    await expect(company).toHaveValue("Edited company name");
    expect((await state()).monitoringAllowed).toBe(false);
  });
}

test("26–27 · website setup resumes after sign-in and reuses the same project without bypassing verification", async ({
  owner,
}) => {
  test.setTimeout(60_000);
  const host = "studio-onboarding.invalid";
  const context = owner.context();
  const cookies = await context.cookies();
  await context.clearCookies();
  await owner.goto("/");
  await owner.getByRole("link", { name: "Set up your website" }).click();
  await expect(owner).toHaveURL("/start");
  await owner.getByLabel("Website URL").fill(host);
  await button(owner, "Continue").click();
  await expect(button(owner, "Continue with Google")).toBeEnabled();
  await expect(
    owner.getByText("https://" + host + "/", { exact: true }),
  ).toBeVisible();

  await context.addCookies(cookies);
  await owner.reload();
  await expect(owner).toHaveURL(/\/content\?workspace=[^&]+&project=.+/);
  const content = owner.url();
  const { workspace, project } = Object.fromEntries(
    new URL(content).searchParams,
  );
  const path = `/api/v1/workspaces/${workspace}/projects/${project}`;
  const endpoint = path + "/content";
  await expect(owner.getByText("Setup in progress")).toBeVisible();
  await expect(owner.getByRole("heading", { name: "GitHub" })).toBeVisible();
  await expect(
    owner.getByRole("heading", { name: "Google Search Console" }),
  ).toBeVisible();
  await expect(button(owner, "Activate Autopilot")).toBeDisabled();
  await expect
    .poll(
      async () => {
        const response = await owner.request.get(path + "/site-profile");
        return (await response.json()).read?.status;
      },
      { timeout: 25000 },
    )
    .toBe("unreadable");
  await button(owner, "DNS TXT").click();
  const proof = owner.getByText("_pedicule." + host, { exact: true });
  await expect(proof).toBeVisible();
  await owner.reload();
  await expect(proof).toBeVisible();

  const denied = await owner.request.post(endpoint + "/activate", {
    headers: { Origin: baseURL },
    data: {},
  });
  expect(denied.status()).toBe(409);
  expect(await denied.json()).toMatchObject({ code: "SETUP_INCOMPLETE" });
  const setup = await owner.request.get(endpoint);
  await expect(setup).toBeOK();
  expect(await setup.json()).toMatchObject({
    verified: false,
    repository: null,
    google: false,
    launch: "idle",
  });
  await owner.getByRole("link", { name: "View website" }).click();
  await expect(owner).toHaveURL(/\/dashboard\?/);
  await owner
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "Content", exact: true })
    .click();
  await expect(owner).toHaveURL(content);
  await expect(proof).toBeVisible();

  await owner.goto("/start?workspace=" + workspace);
  await owner
    .getByLabel("Website URL")
    .fill("https://" + host.toUpperCase() + "/");
  await button(owner, "Continue").click();
  await expect(owner).toHaveURL(content);
  await expect(proof).toBeVisible();
});
