import { execFileSync } from "node:child_process";
import { env } from "node:process";
import { URL, URLSearchParams } from "node:url";
import { expect, type Page } from "@playwright/test";

export function fixture(
  script:
    | "report-data"
    | "google-data"
    | "keyword-data"
    | "research-data"
    | "content-data",
  ...args: string[]
) {
  return JSON.parse(
    execFileSync("bun", ["--no-env-file", "tests/" + script + ".ts", ...args], {
      cwd: new URL("../../packages/db/", import.meta.url),
      encoding: "utf8",
      env: {
        PATH: env.PATH,
        DATABASE_URL: env.DATABASE_URL,
        DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
        WORKER_DATABASE_URL: env.WORKER_DATABASE_URL,
      },
    }),
  );
}

export function project(userId: string, ...citationDate: [] | [string]) {
  const {
    workspaceId,
    projectId,
    otherId,
  }: {
    workspaceId: string;
    projectId: string;
    otherId: string;
  } = fixture("report-data", userId, "sources", ...citationDate);
  const workspace = "/api/v1/workspaces/" + workspaceId;
  const params = new URLSearchParams({
    workspace: workspaceId,
    project: projectId,
  });
  return {
    workspaceId,
    projectId,
    otherId,
    workspace,
    api: workspace + "/projects/" + projectId,
    settings: "/dashboard?" + params + "&view=google",
    sources: "/sources?" + params,
  };
}

export async function fitsPhone(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
}
