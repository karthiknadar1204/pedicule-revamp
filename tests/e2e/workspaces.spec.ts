import { URL } from "node:url";
import {
  expect,
  test as base,
  type Browser,
  type Page,
} from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";

type Actor = { page: Page; email: string };

async function signedIn(
  { browser }: { browser: Browser },
  use: (actor: Actor) => Promise<void>,
) {
  const page = await browser.newPage({ baseURL });
  try {
    await withSession(page.context(), ({ user }) =>
      use({ page, email: user.email }),
    );
  } finally {
    await page.close();
  }
}

const test = base.extend<{ owner: Actor; editor: Actor; other: Actor }>({
  owner: signedIn,
  editor: signedIn,
  other: signedIn,
});

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const link = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true });

async function createProject(page: Page, name: string) {
  await button(page, "New project").click();
  await page.getByLabel("Project name").fill(name);
  await button(page, "Create project").click();
  const href = await link(page, name).getAttribute("href");
  const url = new URL(href!, baseURL);
  const workspace = url.searchParams.get("workspace");
  const project = url.searchParams.get("project");
  expect(workspace).toBeTruthy();
  expect(project).toBeTruthy();
  return {
    url: url.href,
    workspace: `/api/v1/workspaces/${workspace}`,
    api: `/api/v1/workspaces/${workspace}/projects/${project}`,
  };
}

async function invite(
  page: Page,
  recipient: Actor,
  role: "editor" | "admin",
  project: string,
) {
  await button(page, "Invite member").click();
  await page.getByLabel("Email address").fill(recipient.email);
  await page.getByRole("combobox", { name: "Role" }).selectOption(role);
  await page.getByRole("checkbox", { name: project }).check();
  await button(page, "Create invitation").click();
  const invitation = new URL(
    await page.getByLabel("Invitation link").inputValue(),
  );
  expect(invitation.origin).toBe(baseURL);
  expect(invitation.pathname).toBe("/invite");
  expect(invitation.search).toBe("");
  expect(invitation.hash).toBeTruthy();
  await button(page, "Done").click();
  await redeem(recipient.page, invitation);
  await expect(link(recipient.page, project)).toBeVisible();
  await page.reload();
  return invitation;
}

async function redeem(page: Page, invitation: URL) {
  await page.goto(invitation.href);
  await expect(page).toHaveURL("/invite");
  await button(page, "Accept invitation").click();
}

async function manage(page: Page, actor: Actor) {
  const member = page.getByRole("listitem").filter({ hasText: actor.email });
  await member.getByRole("button", { name: "Manage access" }).click();
}

test("workspace and project access follows the current grant in three browser profiles", async ({
  owner: { page },
  editor,
  other,
}) => {
  test.setTimeout(60_000);
  const stopApi = await startApi("e2e-workspaces");
  try {
    await page.goto("/dashboard");
    const picker = page.getByRole("combobox", { name: "Workspace" });
    const personal = await picker.inputValue();
    await expect(link(page, "Operations")).toHaveCount(0);
    expect((await page.request.get("/api/v1/operations?days=7")).status()).toBe(
      403,
    );
    expect((await page.request.get("/api/v1/operations?days=1")).status()).toBe(
      400,
    );
    await button(page, "New workspace").click();
    await page.getByLabel("Workspace name").fill("Harbor Agency");
    await button(page, "Create workspace").click();
    await expect(picker.locator("option:checked")).toHaveText("Harbor Agency");
    const north = await createProject(page, "North Studio");
    const south = await createProject(page, "South Studio");
    expect(south.workspace).toBe(north.workspace);
    await picker.selectOption(personal);
    await expect(link(page, "North Studio")).toHaveCount(0);
    await picker.selectOption({ label: "Harbor Agency" });
    await link(page, "North Studio").click();
    await page.getByLabel("Scheduled work").check();
    await button(page, "Save schedule").click();
    await expect(page.getByRole("status")).toHaveText("Schedule saved.");

    await other.page.goto("/dashboard");
    await expect(button(other.page, "New project")).toBeVisible();
    await expect(other.page.getByText("Harbor Agency")).toHaveCount(0);
    expect((await other.page.request.get(north.api)).status()).toBe(404);
    expect((await other.page.goto(north.url))?.status()).toBe(404);

    await link(page, "Members").click();
    const invitation = await invite(page, editor, "editor", "North Studio");
    await expect(link(editor.page, "South Studio")).toHaveCount(0);
    await expect(link(editor.page, "Members")).toHaveCount(0);
    await redeem(editor.page, invitation);
    await expect(
      editor.page.getByRole("main").getByRole("alert"),
    ).toContainText("This invitation is unavailable");
    const hidden = await editor.page.goto(south.url);
    expect(hidden?.status()).toBe(404);
    expect(await hidden?.text()).not.toContain("South Studio");
    const forbidden = await editor.page.request.patch(south.api, {
      headers: { Origin: baseURL },
      data: { name: "Cross-project edit" },
    });
    expect(forbidden.status()).toBe(404);

    await editor.page.goto(north.url);
    await expect(editor.page.getByLabel("Scheduled work")).toHaveCount(0);
    await editor.page.getByLabel("Project name").fill("North Media");
    await button(editor.page, "Save changes").click();
    await expect(editor.page.getByRole("status")).toHaveText("Changes saved.");
    expect(await (await page.request.get(north.api)).json()).toMatchObject({
      name: "North Media",
      scheduled: true,
    });
    expect(await (await page.request.get(south.api)).json()).toMatchObject({
      name: "South Studio",
    });
    await link(page, "Activity").click();
    const rename = page
      .getByRole("listitem")
      .filter({ hasText: "Renamed project" });
    await expect(rename).toContainText("North Media");
    const activity = north.workspace + "/activity/search";
    expect((await editor.page.request.get(activity)).status()).toBe(403);
    expect((await other.page.request.get(activity)).status()).toBe(404);
    expect(
      (
        await page.request.get(activity + "?from=2026-12-02&to=2026-12-01")
      ).status(),
    ).toBe(400);
    expect((await page.request.get(activity + "?page=0")).status()).toBe(400);
    await page
      .getByRole("searchbox", { name: "Search activity" })
      .fill("rENAMED");
    await page
      .getByRole("combobox", { name: "Project", exact: true })
      .selectOption({ label: "North Media" });
    await page
      .getByRole("combobox", { name: "Category" })
      .selectOption("workspace");
    await button(page, "Search").click();
    await expect(page).toHaveURL(/q=rENAMED/);
    await expect(rename).toContainText("North Media");
    await expect(page.getByText("Created project South Studio")).toHaveCount(0);
    await page
      .getByRole("combobox", { name: "Project", exact: true })
      .selectOption({ label: "South Studio" });
    await button(page, "Search").click();
    await expect(
      page.getByText("No activity matches these filters."),
    ).toBeVisible();
    await link(page, "Reset").click();
    await expect(rename).toContainText("North Media");
    expect(await page.locator("body").innerText()).not.toContain(
      invitation.hash.slice(1),
    );

    await link(page, "Members").click();
    await manage(page, editor);
    await page.getByRole("combobox", { name: "Role" }).selectOption("viewer");
    await page.getByRole("checkbox", { name: "North Media" }).uncheck();
    await page.getByRole("checkbox", { name: "South Studio" }).check();
    await button(page, "Save changes").click();
    await expect(button(page, "Save changes")).toHaveCount(0);
    expect((await editor.page.request.get(north.api)).status()).toBe(404);
    await editor.page.goto(south.url);
    await expect(
      editor.page.getByRole("heading", { name: "South Studio" }),
    ).toBeVisible();
    await expect(button(editor.page, "Save changes")).toHaveCount(0);
    const readOnly = await editor.page.request.patch(south.api, {
      headers: { Origin: baseURL },
      data: { name: "Viewer edit" },
    });
    expect(readOnly.status()).toBe(403);
    await manage(page, editor);
    await button(page, "Remove member").click();
    await button(page, "Confirm removal").click();
    await expect(page.getByText(editor.email)).toHaveCount(0);
    expect((await editor.page.request.get(south.api)).status()).toBe(404);

    await invite(page, other, "admin", "North Media");
    await manage(page, other);
    await button(page, "Transfer ownership").click();
    await button(page, "Confirm transfer").click();
    await expect(link(page, "South Studio")).toBeVisible();
    await expect(link(page, "Members")).toHaveCount(0);
    await other.page.reload();
    await expect(link(other.page, "Members")).toBeVisible();
    await expect(link(other.page, "South Studio")).toBeVisible();
    expect(
      (await page.request.get(north.workspace + "/members")).status(),
    ).toBe(403);
  } finally {
    await stopApi();
  }
});
