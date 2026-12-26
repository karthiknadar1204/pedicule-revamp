import { readdir, readFile, lstat } from "node:fs/promises";
import { join, posix } from "node:path";
import { packTar, type TarEntry } from "modern-tar";
import { PreviewError } from "./docker";

const lockfiles = {
  "package-lock.json": "npm",
  "npm-shrinkwrap.json": "npm",
  "bun.lock": "bun",
  "bun.lockb": "bun",
  "pnpm-lock.yaml": "pnpm",
  "yarn.lock": "yarn",
} as const;
const unsafe =
  /(^|\/)(?:\.env[^/]*|\.git|\.npmrc|\.yarnrc[^/]*|\.netrc|\.ssh|\.aws|\.config|node_modules|[^/]*\.(?:pem|key|pfx|p12|jks)|id_(?:rsa|ed25519)|(?:credentials|service-account)[^/]*\.json)(?:$|\/)/i;

export async function tree(directory: string) {
  const files = new Map<string, Buffer>();
  let size = 0;
  async function scan(prefix: string) {
    for (const item of await readdir(join(directory, prefix), {
      withFileTypes: true,
    })) {
      const name = posix.join(prefix, item.name);
      if (unsafe.test(name)) continue;
      if (item.isDirectory()) {
        await scan(name);
        continue;
      }
      if (!item.isFile() || /[\\\p{Cc}]/u.test(name))
        throw new PreviewError("GITHUB_UNSAFE");
      const path = join(directory, name);
      const info = await lstat(path);
      size += info.size;
      if (size > 256 * 1024 * 1024 || files.size >= 30000)
        throw new PreviewError("GITHUB_TOO_LARGE");
      if (info.nlink !== 1 || !info.isFile())
        throw new PreviewError("GITHUB_UNSAFE");
      files.set(name, await readFile(path));
    }
  }
  await scan("");
  return files;
}

export function archive(files: Map<string, Buffer>) {
  const entries: TarEntry[] = [];
  for (const [name, body] of files)
    entries.push({ header: { name, size: body.length }, body });
  return packTar(entries);
}

export function buildPlan(files: Map<string, Buffer>, root: string) {
  if (
    root &&
    (root.includes("\\") ||
      root.split("/").some((v) => !v || v === "." || v === ".."))
  )
    throw new PreviewError("GITHUB_UNSAFE");
  const file = files.get(posix.join(root, "package.json"));
  const scripts = file ? JSON.parse(file.toString()).scripts : null;
  if (!scripts?.build) {
    if (files.has(posix.join(root, "index.html"))) return null;
    throw new PreviewError("UNSUPPORTED_BUILD");
  }
  const manifests = new Map(
    [...files].filter(([name]) =>
      /(^|\/)(?:package\.json|pnpm-workspace\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/.test(
        name,
      ),
    ),
  );
  let current = root;
  for (;;) {
    const locks = Object.keys(lockfiles).filter((k) =>
      files.has(posix.join(current, k)),
    ) as (keyof typeof lockfiles)[];
    if (locks.length) {
      const pkg = files.get(posix.join(current, "package.json"));
      const declared = pkg ? JSON.parse(pkg.toString()).packageManager : null;
      const match =
        typeof declared === "string" &&
        /^(bun|npm|pnpm|yarn)@(\d+\.\d+\.\d+)(?:\+.*)?$/.exec(declared);
      const choices = locks.filter((k) => !match || lockfiles[k] === match[1]);
      const selected = choices[0];
      if (choices.length !== 1 || !selected)
        throw new PreviewError("AMBIGUOUS_LOCKFILE");
      const manager = lockfiles[selected];
      const version = match ? match[2] : undefined;
      const berry =
        manager === "yarn" &&
        (!version || Number(version.split(".")[0]) >= 2) &&
        files
          .get(posix.join(current, selected))!
          .toString()
          .includes("__metadata:");
      if (berry && !version) throw new PreviewError("UNSUPPORTED_BUILD");
      const install =
        manager === "npm"
          ? ["ci", "--ignore-scripts", "--no-fund", "--no-audit"]
          : berry
            ? ["install", "--immutable", "--mode=skip-build"]
            : ["install", "--frozen-lockfile", "--ignore-scripts"];
      const tool =
        manager === "npm"
          ? "npm"
          : manager === "bun"
            ? "/tmp/pm/bun"
            : "/tmp/pm/node_modules/.bin/" + manager;
      const dependency =
        manager === "npm"
          ? null
          : (berry ? "@yarnpkg/cli-dist" : manager) +
            "@" +
            (version ??
              { bun: "1.3.3", pnpm: "10.28.2", yarn: "1.22.22" }[manager]);
      return {
        manifests,
        current,
        manager,
        install,
        tool,
        dependency,
        build: scripts.build,
        start: scripts.start ? "start" : scripts.preview ? "preview" : null,
      };
    }
    if (!current) throw new PreviewError("MISSING_LOCKFILE");
    const parent = posix.dirname(current);
    current = parent === "." ? "" : parent;
  }
}
