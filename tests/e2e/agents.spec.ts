import { expect, test } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { URL } from "node:url";
import { baseURL, startApi, withSession } from "./api.js";

test.use({ trace: "off" });

for (const permission of [
  null,
  {
    scope: "checks",
    label: /Run checks using your project keys/,
    access: "Run checks with project keys",
  },
  {
    scope: "suggestions",
    label: /Propose article ideas for your approval/,
    access: "Propose article ideas",
  },
]) {
  const scopes = permission ? ["read", permission.scope] : ["read"];
  const access = permission?.access ?? "Read project";
  test(`24 · grant CLI access to ${access}, inspect activity and revoke it`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const stop = await startApi("e2e-agents");
    const directory = await mkdtemp(join(tmpdir(), "pedicule-cli-"));
    const args = ["--no-env-file", "src/index.ts"];
    const options = {
      cwd: new URL("../../apps/cli/", import.meta.url),
      env: { PATH: env.PATH, PEDICULE_CONFIG_DIR: directory },
    };
    const cli = (command: string) =>
      spawnSync("bun", [...args, command], {
        ...options,
        encoding: "utf8",
        timeout: 10_000,
      });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    try {
      await withSession(page.context(), async () => {
        const name = "CLI project";
        await page.goto("/dashboard");
        await button("New project").click();
        await page.getByLabel("Project name").fill(name);
        await button("Create project").click();
        const href = await page
          .getByRole("link", { name, exact: true })
          .getAttribute("href");
        const params = new URL(href!, baseURL).searchParams;
        const workspaceId = params.get("workspace");
        const projectId = params.get("project");

        const login = spawn(
          "bun",
          [
            ...args,
            "login",
            "--no-open",
            "--url",
            baseURL,
            ...(permission
              ? ["--scopes", "read,prompts," + permission.scope]
              : []),
          ],
          options,
        );
        const done = once(login, "close");
        const output = text(login.stdout);
        try {
          const lines = createInterface({ input: login.stderr });
          const { value } = await lines[Symbol.asyncIterator]().next();
          if (!value?.startsWith(baseURL + "/api/oauth/authorize?"))
            throw new Error("CLI did not start browser authorization");
          await page.goto(value);
          await expect(page.getByRole("combobox")).toContainText(name);
          await expect(page.getByRole("checkbox")).toHaveCount(
            permission ? 2 : 0,
          );
          if (permission) {
            const grant = page.getByRole("checkbox", {
              name: permission.label,
            });
            await expect(grant).not.toBeChecked();
            await grant.click();
            await expect(grant).toBeChecked();
            await expect(
              page.getByRole("checkbox", {
                name: /Create draft buyer questions/,
              }),
            ).not.toBeChecked();
          }
          await button("Allow access").click();
          await expect(
            page.getByText(
              "Return to the terminal to finish signing in to Pedicule.",
            ),
          ).toBeVisible();
          expect((await done)[0]).toBe(0);
          expect(JSON.parse(await output)).toMatchObject({
            connected: true,
            scopes,
          });
        } finally {
          if (login.exitCode === null) login.kill();
        }

        expect(JSON.parse(cli("get_project").stdout)).toMatchObject({
          workspaceId,
          id: projectId,
          name,
        });
        const catalog = JSON.parse(cli("list").stdout);
        expect(catalog).toMatchObject({ workspaceId, projectId, scopes });
        expect(
          catalog.operations.some(
            (op: { name: string }) => op.name === "propose_suggestion",
          ),
        ).toBe(permission?.scope === "suggestions");
        expect(JSON.parse(cli("get_content").stdout)).toMatchObject({
          nextId: null,
          rows: [],
        });
        await page.goto(
          "/settings/agents?workspace=" + workspaceId + "&project=" + projectId,
        );
        await expect(
          page.getByText(
            "REST API · Read project" + (permission ? " · " + access : ""),
            { exact: true },
          ),
        ).toBeVisible();
        await expect(
          page.getByText("get_project", { exact: true }),
        ).toBeVisible();
        await button("Revoke").click();
        await button("Revoke access").click();
        await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
        const denied = cli("get_project");
        expect(denied.status).toBe(1);
        expect(denied.stderr).toContain("HTTP 401 UNAUTHORIZED");
        expect(JSON.parse(cli("logout").stdout)).toEqual({ connected: false });
        expect(existsSync(join(directory, "session.json"))).toBe(false);
      });
    } finally {
      await stop();
      await rm(directory, { recursive: true, force: true });
    }
  });
}
