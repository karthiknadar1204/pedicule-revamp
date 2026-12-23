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

test("24 · approve a read-only CLI connection, inspect activity and revoke it", async ({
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
        [...args, "login", "--no-open", "--url", baseURL],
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
        await expect(page.getByRole("checkbox")).toHaveCount(0);
        await button("Allow access").click();
        await expect(
          page.getByText(
            "Return to the terminal to finish signing in to Pedicule.",
          ),
        ).toBeVisible();
        expect((await done)[0]).toBe(0);
        expect(JSON.parse(await output)).toMatchObject({
          connected: true,
          scopes: ["read"],
        });
      } finally {
        if (login.exitCode === null) login.kill();
      }

      expect(JSON.parse(cli("get_project").stdout)).toMatchObject({
        workspaceId,
        id: projectId,
        name,
      });
      expect(JSON.parse(cli("get_content_queue").stdout)).toEqual({
        rows: [],
        total: 0,
        offset: 0,
      });
      expect(JSON.parse(cli("list").stdout)).toMatchObject({
        workspaceId,
        projectId,
        scopes: ["read"],
      });
      await page.goto(
        "/settings/agents?workspace=" + workspaceId + "&project=" + projectId,
      );
      await expect(
        page.getByText("REST API · Read project", { exact: true }),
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
