import { test, expect } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeRepository } from "@repo/contracts";
import { archiveBytes, downloadLocation } from "./archive";
import { GithubError, safePublicationPath, safeSourceText } from "./index";
import { fileLimit, sourcePath, type Entry } from "./native-source";
import { publicationPlan, validatePaths } from "./publish";
import { assertHead } from "./repository-client";

const root = "apps/web";

test("source selection reads site and shared design files without allowing changes to tooling or sibling applications", () => {
  for (const path of [
    "packages/ui/src/button.tsx",
    "apps/web/app/globals.css",
    "apps/web/app/layout.tsx",
    "apps/web/package.json",
  ])
    expect(sourcePath(path, root)).toBe(true);
  for (const path of [
    "packages/ui/src/button.tsx",
    "apps/web/app/layout.tsx",
    "apps/web/package.json",
    "apps/web/next.config.ts",
    "apps/web/proxy.ts",
    "apps/web/AGENTS.md",
    "apps/web/app/route.ts",
    "apps/web/.github/workflows/content.yml",
  ])
    expect(safePublicationPath(path, root)).toBe(false);
  for (const path of [
    "apps/webx/index.html",
    "apps/web/app/api/route.ts",
    "apps/web/../admin/index.html",
    "apps/web/.env.local",
    "apps/web/credentials.json",
    "apps/web/node_modules/a/index.js",
    "apps/web/app/(app)/settings/page.tsx",
    "apps/web/accounts/auth.ts",
    "apps/web/db/users.ts",
    "apps/web/lib/session.ts",
    "apps/web/server/config.json",
    "apps/web/.github/workflows/release.yml",
    "apps/web/AGENTS.md",
  ])
    expect(sourcePath(path, root)).toBe(false);
  for (const path of [
    "app/page.tsx",
    "app/sitemap.ts",
    "app/(marketing)/notes/[slug]/page.tsx",
    "content/field-notes/how-to-organise-international-product-photography.mdx",
    "lib/public-content.ts",
    "lib/markdown/registry.ts",
    "src/pages/learn/index.astro",
  ])
    expect(safePublicationPath(root + "/" + path, root)).toBe(true);
});

test("literal credentials never appear in provider context", () => {
  const value = "abcdefgh".repeat(5);
  for (const content of [
    "Bearer " + value,
    "postgres://app:" + value + "@database.internal/postgres",
    "-----BEGIN PRIVATE KEY-----",
    JSON.stringify({ apiKey: value }),
    "const githubAccessToken = '" + value + "';",
    "const clientSecret = '" + value + "';",
    "ghp_" + value,
    "AKIA" + "ABCD1234".repeat(2),
    "ASIA" + "ABCD1234".repeat(2),
    "sk-proj-" + value,
    "file\x00bytes",
  ])
    expect(safeSourceText(content)).toBe(false);
  expect(
    safeSourceText(
      "https://registry.npmjs.org/get-east-asian-width/-/get-east-asian-width-1.3.1.tgz",
    ),
  ).toBe(true);
  expect(
    safeSourceText("const clientSecret = process.env.CLIENT_SECRET;"),
  ).toBe(true);
});

test("archive redirects stay pinned to the requested repository and commit", () => {
  const sha = "f".repeat(40);
  const url = "https://codeload.github.com/owner/repo/legacy.tar.gz/" + sha;
  expect(
    downloadLocation(url + "?token=download", "owner/repo", sha).origin,
  ).toBe("https://codeload.github.com");
  for (const candidate of [
    null,
    url + "/extra",
    url.replace("https:", "http:"),
    url.replace("codeload.", "other."),
    url.replace("github.com", "github.com.example"),
    url.replace("owner", "other"),
    url.replace(sha, "main"),
    url.replace("codeload", "user@codeload"),
  ])
    expect(() => downloadLocation(candidate, "owner/repo", sha)).toThrow(
      "GITHUB_UNSAFE",
    );
});

test("native publication plans preserve exact bytes and base when replayed against a real repository", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "pedicule-git-"));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "commit.gpgSign=false",
        "-c",
        "user.name=Integration",
        "-c",
        "user.email=tests@example.test",
        ...args,
      ],
      { cwd },
    );
  try {
    git("init", "-q", "-b", "main");
    const files = {
      "apps/web/app/page.tsx":
        "export default function Home(){return <h1>Printing</h1>}",
      "apps/web/app/layout.tsx":
        'export const metadata = { metadataBase: new URL("https://studio.example") }',
    };
    mkdirSync(join(cwd, root, "app"), { recursive: true });
    for (const [path, source] of Object.entries(files))
      writeFileSync(join(cwd, path), source);
    symlinkSync("app", join(cwd, root, "linked"));
    git("add", "--all");
    git("commit", "-qm", "Initial site");
    const sha = git("rev-parse", "HEAD").toString().trim();
    const tree = new Map<string, Entry>();
    for (const line of git("ls-tree", "-rt", "HEAD")
      .toString()
      .trim()
      .split("\n")) {
      const [mode, type, hash, path] = line.split(/\s+/);
      tree.set(path!, { path: path!, mode: mode!, type: type!, sha: hash! });
    }
    const report = analyzeRepository({
      files,
      paths: [...tree.keys()],
      hostname: "studio.example",
      brand: "Printing",
      homepage: null,
      protectedBranch: false,
      truncated: false,
      deploymentUrls: ["https://studio.vercel.app"],
    });
    const repo = {
      sha,
      branch: "main",
      installationId: 1,
      repositoryId: 1,
      fullName: "owner/site",
      report,
    };
    expect(report.status).toBe("blog_required");
    const changes = {
      "apps/web/app/page.tsx": files["apps/web/app/page.tsx"].replace(
        "Printing",
        "Printing exposed",
      ),
      "apps/web/content/guides/first.md": "# Test\r\n\r\nPrésentation\r\n",
    };
    const title = "Update printing guide";
    const plan = publicationPlan(repo, { title, files: changes });
    validatePaths(tree, Object.keys(changes));
    for (const invalid of [
      root + "/linked/page.tsx",
      root + "/App/page.tsx",
      root + "/app/page.tsx/post.ts",
    ])
      expect(() => validatePaths(tree, [invalid])).toThrow("GITHUB_UNSAFE");
    const replay = publicationPlan(repo, {
      title,
      files: Object.fromEntries(Object.entries(changes).reverse()),
    });
    expect(replay).toEqual(plan);
    for (const entry of plan.tree) {
      mkdirSync(join(cwd, entry.path, ".."), { recursive: true });
      writeFileSync(join(cwd, entry.path), entry.content);
    }
    git("switch", "-qc", plan.branch);
    git("add", "--all");
    git("commit", "-qm", plan.title);
    for (const [path, content] of Object.entries(changes))
      expect(git("show", "HEAD:" + path).toString()).toBe(content);
    expect(git("rev-parse", "main").toString().trim()).toBe(sha);
    const head = git("rev-parse", "HEAD").toString().trim();
    const base = { branch: plan.branch, sha: head };
    const stacked = publicationPlan(repo, { title, files: changes, base });
    expect(stacked.branch).not.toBe(plan.branch);
    expect(stacked.base).toEqual(base);
    expect(() =>
      publicationPlan(repo, {
        title,
        files: changes,
        base: { branch: "other", sha: head },
      }),
    ).toThrow(GithubError);
    expect(() =>
      publicationPlan(repo, {
        title,
        files: { [root + "/page.tsx"]: "x".repeat(fileLimit + 1) },
      }),
    ).toThrow("GITHUB_TOO_LARGE");
    expect(() =>
      assertHead(
        { branch: "main", sha: head, protectedBranch: false, homepage: null },
        repo,
      ),
    ).toThrow("GITHUB_CHANGED");
    const archive = git("archive", "--format=tar.gz", "--prefix=site/", "main");
    const response = await fetch(
      "data:application/gzip;base64," + archive.toString("base64"),
    );
    expect(await archiveBytes(response)).toEqual(archive);
    await expect(
      archiveBytes(await fetch("data:text/html,%3Chtml%3E")),
    ).rejects.toMatchObject({ code: "GITHUB_UNSAFE" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
