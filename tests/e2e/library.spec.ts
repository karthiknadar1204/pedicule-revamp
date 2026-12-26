import { Buffer } from "node:buffer";
import {
  expect,
  test as base,
  type Locator,
  type Page,
} from "@playwright/test";
import { baseURL, connectOpenAI, startApi, withSession } from "./api.js";

const headers = { Origin: baseURL };
const website = "https://northstar.invalid/";
const discovery = "Which tools support shared budgets?";
const comparison = "How does Ledger compare with Harbor?";
const branded = "Does Beacon support monthly reports?";
const constraint = "Under $50 a month";
const buyer = { name: "Founders", evidence: "Sales call" };
const topic = { name: "Budgeting", evidence: "Pricing page" };
const rival = {
  name: "Southbank",
  aliases: ["Harbor"],
  exclusions: ["Harbor Street"],
  evidence: "Customer interview",
  domains: ["southbank.invalid"],
  confirmed: true,
};

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post(path, { headers, data });
  await expect(response).toBeOK();
  return response.json();
}

async function read(page: Page, path: string) {
  const response = await page.request.get(path);
  await expect(response).toBeOK();
  return response.json();
}

async function setup(page: Page) {
  const workspace = await post(page, "/api/v1/workspaces", { name: "Agency" });
  const path = "/api/v1/workspaces/" + workspace.id;
  const project = await post(page, path + "/projects", { name: "Northstar" });
  const api = path + "/projects/" + project.id;
  const dashboard = `/dashboard?workspace=${workspace.id}&project=${project.id}`;
  expect((await page.request.get(api + "/library")).status()).toBe(409);
  await post(page, api + "/domains", { url: website });
  await expect(
    await page.request.patch(api + "/site-profile", {
      headers,
      data: {
        company: "Northstar",
        language: "en",
        market: "India",
        timeZone: "Asia/Kolkata",
        description: "",
        exclusions: [],
        subdomains: [],
        products: ["Beacon", "Ledger"],
        reviewed: true,
      },
    }),
  ).toBeOK();
  await connectOpenAI(page.request, api, false);
  return { api, path, projectId: project.id as string, dashboard };
}

const test = base.extend<{ project: Awaited<ReturnType<typeof setup>> }>({
  project: async ({ page }, use) => {
    const stop = await startApi("e2e-library");
    try {
      await withSession(page.context(), async () => use(await setup(page)));
    } finally {
      await stop();
    }
  },
});

const button = (root: Page | Locator, name: string) =>
  root.getByRole("button", { name, exact: true });
const textbox = (root: Page | Locator, name: string) =>
  root.getByRole("textbox", { name, exact: true });
const select = (root: Page | Locator, name: string, label: string) =>
  root.getByRole("combobox", { name, exact: true }).selectOption({ label });
const question = (page: Page, text: string) =>
  page
    .getByRole("listitem")
    .filter({ has: page.getByText(text, { exact: true }) });

async function submit(dialog: Locator, action: string) {
  await button(dialog, action).click();
  await expect(dialog).toBeHidden();
}

test("unfinished projects lead to website setup before opening buyer questions", async ({
  page,
  project: { path, dashboard, projectId },
}) => {
  const fresh = await post(page, path + "/projects", { name: "New company" });
  const project = dashboard.replace(projectId, fresh.id);
  const prompts = project.replace("/dashboard", "/prompts");
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  await page.goto(project.replace("/dashboard", "/home"));
  await expect(link("Set up website")).toBeVisible();
  await expect(link("Question library")).toHaveCount(0);
  await link("Prompts").click();
  await expect(page.getByRole("heading", { name: "Prompts" })).toBeVisible();
  await expect(link("Question library")).toHaveCount(0);
  await link("Set up website").click();
  await expect(textbox(page, "Website URL")).toBeVisible();
  await link("AI providers").click();
  await expect(
    page.getByRole("heading", { name: "Choose questions first" }),
  ).toBeVisible();
  await link("Open project").click();
  await textbox(page, "Website URL").fill("https://new-company.invalid/");
  await button(page, "Add website").click();
  await expect(textbox(page, "Company name")).toBeVisible();
  await page.goto(project + "&view=library");
  await link("Set up website").click();
  await expect(textbox(page, "Company name")).toBeVisible();
  await textbox(page, "Company name").fill("New company");
  await textbox(page, "Market").fill("India");
  await textbox(page, "Language").fill("en");
  await textbox(page, "Product 1").fill("Studio");
  await button(page, "Finish setup").click();
  await expect(link("Buyer questions")).toBeVisible();
  await page.goto(prompts);
  await link("Question library").click();
  await expect(
    page.getByRole("heading", { name: "Buyer questions" }),
  ).toBeVisible();
  await expect(button(page, "Add buyer")).toHaveCount(0);
  await button(page, "Setup").click();
  await expect(button(page, "Add buyer")).toBeVisible();
});

test("reviewed products support CSV preview, variants, saved filters and bulk approval", async ({
  page,
  project: { api, dashboard },
}) => {
  test.setTimeout(60_000);
  const dialog = page.getByRole("dialog");
  await page.goto(dashboard);
  await page.getByRole("link", { name: "Buyer questions" }).click();
  await button(page, "Setup").click();
  for (const [kind, name] of [
    ["buyer", buyer.name],
    ["buyer", "Finance teams"],
    ["topic", topic.name],
  ] as const) {
    await button(page, "Add " + kind).click();
    await textbox(dialog, "Name").fill(name);
    await textbox(dialog, "Evidence").fill("Customer interview");
    await submit(dialog, "Save");
  }
  await button(page, "Edit Beacon").click();
  await textbox(dialog, "Aliases").fill("Beacon Lite");
  await textbox(dialog, "Exclusions").fill("Beacon Street");
  await textbox(dialog, "Evidence").fill("Site heading");
  await submit(dialog, "Save");
  await button(page, "Add competitor").click();
  await textbox(dialog, "Name").fill(rival.name);
  await textbox(dialog, "Domains").fill("southbank.invalid");
  await textbox(dialog, "Aliases").fill("Harbor");
  await submit(dialog, "Save");
  await expect(page.getByText("Suggested", { exact: true })).toBeVisible();
  await button(page, "Edit " + rival.name).click();
  await dialog.getByRole("checkbox", { name: "Confirmed" }).check();
  await submit(dialog, "Save");
  await button(page, "Questions").click();
  await button(page, "Generate questions").click();
  await dialog.getByRole("spinbutton").fill("20");
  await select(dialog, "Product", "Ledger");
  await button(dialog, "Preview cost").click();
  await expect(dialog).toContainText("Estimated cost $0.005479");
  await expect(button(dialog, "Generate suggestions")).toBeEnabled();
  await button(dialog, "Edit selection").click();
  await expect(dialog.getByRole("spinbutton")).toHaveValue("20");
  await button(dialog, "Close").click();
  await button(page, "New question").click();
  await textbox(dialog, "Question").fill(discovery);
  await select(dialog, "Specificity", "Mid");
  await select(dialog, "Product", "Beacon");
  await select(dialog, "Buyer", buyer.name);
  await select(dialog, "Topic", topic.name);
  await textbox(dialog, "Intent").fill("Find tools");
  await textbox(dialog, "Target URL").fill(website + "beacon");
  await submit(dialog, "Save draft");
  await button(page, "New question").click();
  await button(dialog, "Comparison").click();
  await expect(textbox(dialog, "Question")).toHaveValue(/Beacon and Southbank/);
  await expect(dialog).toContainText("names a brand");
  await textbox(dialog, "Question").fill(discovery);
  await expect(dialog.getByRole("alert")).toContainText("Duplicate question");
  await expect(button(dialog, "Save draft")).toBeDisabled();
  await button(dialog, "Close").click();
  await button(question(page, discovery), "Variant").click();
  await textbox(dialog, "Constraints").fill(constraint);
  await button(dialog, "Generate variant").click();
  await expect(textbox(dialog, "Question")).toHaveValue(/Under \$50 a month/);
  await submit(dialog, "Save draft");

  await button(page, "Import CSV").click();
  await dialog.getByLabel("CSV file").setInputFiles({
    name: "questions.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "text,product,buyer,topic,market,language,journey,intent,targetUrl,evidence",
        `"${comparison}",Ledger,Finance teams,Budgeting,Canada,en,decision,Compare,${website}ledger,"Email, Apr 2"`,
        `"${branded}",Beacon,Founders,Budgeting,India,en,consideration,Assess,${website}beacon,Sales`,
        `"${comparison}",Ledger,Finance teams,Budgeting,Canada,en,decision,Compare,${website}ledger,Email`,
      ].join("\r\n"),
    ),
  });
  await expect(dialog).toContainText("2 of 3 ready");
  await expect(dialog.getByText("Duplicate", { exact: true })).toBeVisible();
  await submit(dialog, "Import drafts");
  await expect(page.getByText("4 total · 4 drafts · 0 approved")).toBeVisible();
  await expect(question(page, comparison)).toContainText(/comparison/i);
  await expect(question(page, discovery)).toContainText(/discovery/i);
  await expect(question(page, discovery)).toContainText("Mid");
  await expect(question(page, branded)).toContainText(/branded/i);
  await page.getByRole("checkbox", { name: "Select all", exact: true }).check();
  await button(page, "Approve").click();
  await expect(question(page, discovery)).toContainText(/approved/i);
  await page.getByText("Filters", { exact: true }).click();
  await select(page, "Buyer", "Finance teams");
  await expect(question(page, discovery)).toHaveCount(0);
  await button(page, "Save view").click();
  await textbox(dialog, "View name").fill("Finance buyers");
  await submit(dialog, "Save");
  await page.reload();
  await select(page, "Saved views", "Finance buyers");
  await expect(question(page, comparison)).toContainText(/approved/i);
  await expect(question(page, discovery)).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);

  const state = await read(page, api + "/library");
  expect(state.hostname).toBe("northstar.invalid");
  expect(state.products).toMatchObject([
    {
      name: "Beacon",
      aliases: ["Beacon Lite"],
      exclusions: ["Beacon Street"],
      evidence: "Site heading",
    },
    { name: "Ledger" },
  ]);
  expect(state.buyers).toHaveLength(2);
  expect(state.prompts).toHaveLength(4);
  expect(state.prompts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        text: discovery,
        productId: state.products[0].id,
        kind: "discovery",
        market: "India",
        source: "manual",
      }),
      expect.objectContaining({
        text: comparison,
        productId: state.products[1].id,
        kind: "comparison",
        market: "Canada",
        evidence: "Email, Apr 2",
        source: "csv",
      }),
      expect.objectContaining({
        text: branded,
        kind: "branded",
        source: "csv",
      }),
      expect.objectContaining({
        constraints: constraint,
        source: "variant",
        track: "experiment",
      }),
    ]),
  );
  expect(state).not.toHaveProperty("providerSearches");
  for (const prompt of state.prompts) {
    expect(prompt.status).toBe("approved");
    expect(prompt).not.toHaveProperty("providerSearches");
  }
  const set = await post(page, api + "/prompt-sets", {});
  expect(set.questions).toHaveLength(3);
  for (const prompt of set.questions) expect(prompt.track).toBe("monitoring");
  const selectAll = page.getByRole("checkbox", {
    name: "Select all",
    exact: true,
  });
  await selectAll.check();
  await button(page, "Archive").click();
  await expect(question(page, comparison)).toContainText(/archived/i);
  await selectAll.check();
  await button(page, "Restore draft").click();
  await expect(question(page, comparison)).toContainText(/draft/i);
  await button(page, "Delete view").click();
  await expect(page.getByRole("combobox", { name: "Saved views" })).toHaveCount(
    0,
  );
  await expect(question(page, discovery)).toContainText(/approved/i);
});

async function baseQuestion(page: Page, api: string) {
  const products = await read(page, api + "/products");
  const { id: buyerId } = await post(page, api + "/buyers", buyer);
  const { id: topicId } = await post(page, api + "/topics", topic);
  return {
    productId: products[0].id,
    targetUrl: website + "beacon",
    buyerId,
    topicId,
    language: "en",
    market: "India",
    journey: "consideration",
    intent: "Compare options",
    constraints: "",
    source: "manual",
    track: "monitoring",
    evidence: "Sales call",
  };
}

test("the import endpoint handles 100 rows atomically and skips duplicates on replay", async ({
  page,
  project: { api },
}) => {
  const input = await baseQuestion(page, api);
  const path = api + "/prompts/import";
  const rows = Array.from({ length: 99 }, (_, i) => ({
    ...input,
    text: `Which tools support shared budgets for ${i + 1} people?`,
    evidence: "Sales interview. ".repeat(30),
  }));
  const questions = [...rows, rows[0]];
  const oversized = await page.request.post(path, {
    headers,
    data: { questions: [...questions, questions[0]] },
  });
  expect(oversized.status()).toBe(400);
  expect(await read(page, api + "/prompts")).toEqual([]);
  expect(await post(page, path, { questions })).toEqual({
    imported: 99,
    duplicates: 1,
  });
  expect(await post(page, path, { questions })).toEqual({
    imported: 0,
    duplicates: 100,
  });
  const saved = await read(page, api + "/prompts");
  expect(saved).toHaveLength(99);
  for (const row of saved)
    expect(row).toMatchObject({ source: "csv", status: "draft", revision: 1 });
});

test("new revisions and paused questions leave the first approved set unchanged", async ({
  page,
  project: { api, dashboard },
}) => {
  test.setTimeout(60_000);
  const input = await baseQuestion(page, api);
  await post(page, api + "/competitors", rival);
  const first = await post(page, api + "/prompts", {
    ...input,
    text: discovery,
  });
  const second = await post(page, api + "/prompts", {
    ...input,
    text: comparison,
    productId: (await read(page, api + "/products"))[1].id,
    targetUrl: website + "ledger",
  });
  await post(page, api + "/prompts/review", {
    items: [first, second].map(({ id, revision }) => ({ id, revision })),
    status: "approved",
  });
  const dialog = page.getByRole("dialog");
  await page.goto(dashboard + "&view=library");
  await button(page, "Approved sets").click();
  await button(page, "Create set").click();
  await expect(button(page, "Version 1")).toBeVisible();
  const [summary] = await read(page, api + "/prompt-sets");
  const original = await read(page, api + "/prompt-sets/" + summary.id);
  expect(original.count).toBe(2);
  await button(page, "Setup").click();
  await button(page, "Edit " + rival.name).click();
  await textbox(dialog, "Aliases").fill("Wharf");
  await submit(dialog, "Save");
  await button(page, "Questions").click();
  await button(question(page, discovery), "Edit").click();
  const revised = "Which tools support shared budgets for ten people?";
  await textbox(dialog, "Question").fill(revised);
  await textbox(dialog, "Target URL").fill(website + "teams");
  await submit(dialog, "Save draft");
  await expect(question(page, revised)).toContainText(/draft/i);
  const stale = await page.request.post(api + "/prompts/review", {
    headers,
    data: {
      items: [{ id: first.id, revision: first.revision }],
      status: "approved",
    },
  });
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({ code: "STALE_REVISION" });
  await page
    .getByRole("checkbox", { name: "Select " + revised, exact: true })
    .check();
  await button(page, "Approve").click();
  await expect(question(page, revised)).toContainText(/approved/i);
  await button(question(page, revised), "History").click();
  await expect(dialog).toContainText(discovery);
  await expect(dialog).toContainText(revised);
  await button(dialog, "Close").click();
  await page
    .getByRole("checkbox", { name: "Select " + comparison, exact: true })
    .check();
  await button(page, "Pause").click();
  await expect(question(page, comparison)).toContainText(/paused/i);
  await button(page, "Approved sets").click();
  await button(page, "Create set").click();
  await expect(button(page, "Version 2")).toBeVisible();
  await page.reload();
  await button(page, "Approved sets").click();
  await button(page, "Version 1").click();
  await expect(dialog).toContainText(discovery);
  await expect(dialog).toContainText(website + "beacon");
  await expect(dialog).toContainText(comparison);
  await expect(dialog).toContainText("Aliases · Harbor");
  await expect(dialog).not.toContainText("Wharf");
  await button(dialog, "Close").click();
  await button(page, "Version 2").click();
  await expect(dialog).toContainText(revised);
  await expect(dialog).toContainText(website + "teams");
  await expect(dialog).toContainText("Wharf");
  await expect(dialog).not.toContainText(comparison);
  const sets = await read(page, api + "/prompt-sets");
  expect(sets).toHaveLength(2);
  const next = sets.find((set: { version: number }) => set.version === 2);
  expect(await read(page, api + "/prompt-sets/" + next.id)).toMatchObject({
    count: 1,
    context: { competitors: [{ aliases: ["Wharf"] }] },
    questions: [
      {
        id: first.id,
        revision: 2,
        text: revised,
        targetUrl: website + "teams",
      },
    ],
  });
  expect(original.context.competitors[0].aliases).toEqual(["Harbor"]);
  expect(await read(page, api + "/prompt-sets/" + summary.id)).toEqual(
    original,
  );
});

test("viewers can inspect only assigned libraries and cannot write", async ({
  page,
  browser,
  project: { api, path, projectId, dashboard },
}) => {
  const input = await baseQuestion(page, api);
  const prompt = await post(page, api + "/prompts", {
    ...input,
    text: discovery,
  });
  const other = await post(page, path + "/projects", { name: "Private" });
  const viewer = await browser.newPage({ baseURL });
  try {
    await withSession(viewer.context(), async ({ user }) => {
      expect((await viewer.request.get(api + "/library")).status()).toBe(404);
      const invitation = await post(page, path + "/invitations", {
        email: user.email,
        role: "viewer",
        projectIds: [projectId],
      });
      await post(viewer, "/api/v1/invitations/accept", invitation);
      await viewer.goto(dashboard + "&view=library");
      await expect(
        viewer.getByRole("heading", { name: "Buyer questions" }),
      ).toBeVisible();
      await expect(question(viewer, discovery)).toBeVisible();
      await expect(button(viewer, "New question")).toHaveCount(0);
      await expect(button(viewer, "Edit")).toHaveCount(0);
      await button(viewer, "Setup").click();
      await expect(viewer.getByText(buyer.name, { exact: true })).toBeVisible();
      await expect(button(viewer, "Add buyer")).toHaveCount(0);
      const forbidden = await viewer.request.post(api + "/prompts/review", {
        headers,
        data: {
          items: [{ id: prompt.id, revision: prompt.revision }],
          status: "approved",
        },
      });
      expect(forbidden.status()).toBe(403);
      const hidden = await viewer.request.get(
        path + "/projects/" + other.id + "/library",
      );
      expect(hidden.status()).toBe(404);
      expect(await read(page, api + "/prompts")).toEqual([prompt]);
    });
  } finally {
    await viewer.close();
  }
});
