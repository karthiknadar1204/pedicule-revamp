import { posix } from "node:path";
import type { CrawlPage, NativeImplementation } from "@repo/contracts";

export type Project = {
  root: string;
  paths: string[];
  files: ReadonlyMap<string, string>;
  routes: string[];
  pages?: Pick<CrawlPage, "url" | "title" | "h1">[];
};

const unsafe =
  /(?:^|\/)(?:\.|node_modules\/|vendor\/|__tests__\/|(?:test|spec)s?\/|fixtures?\/|__mocks__\/|(?:e2e|coverage|dist|build|out|api|admin|migrations?|auth|private|dashboard|billing|settings|account|internal|login|logout|server|sign-?in|sign-?up|scripts?|db|drizzle|\((?:app|auth|dashboard|private)\))\/|[^/]*(?:secret|credential|service[-_]?account|adminsdk|private[-_]?key|token|password|passwd|htpasswd|auth\.json)[^/]*$)|\.(?:spec|test|stories)\.|[\\?#\p{Cc}]/iu;
const sourceFile = (path: string) =>
  path.length <= 320 &&
  !path.startsWith("/") &&
  !unsafe.test(path) &&
  !/(?:^|\/)(?:billing|auth|server|private|account|dashboard|admin)[-_.]/i.test(
    path,
  );

export function scope(project: Project) {
  const prefix = project.root ? project.root + "/" : "";
  const paths = project.paths
    .filter(
      (path) =>
        sourceFile(path) &&
        path.startsWith(prefix) &&
        (prefix || !/^(?:apps|packages|libs)\/[^/]+\//.test(path)),
    )
    .sort();
  const files = new Map<string, string>();
  for (const path of paths) {
    const text = project.files.get(path);
    if (text && text.length <= 1_000_000 && !text.includes("\0"))
      files.set(path, text);
  }
  return { prefix, paths, files };
}

const moduleName = (path: string) =>
  path
    .replace(/\.(?:[cm]?[jt]sx?|astro|svelte|vue)$/, "")
    .replace(/\/index$/, "");

export function withSharedUI(
  project: Project,
  paths: string[],
  files: ReadonlyMap<string, string>,
  templates: string[],
) {
  const imports = new Set<string>();
  const modules = new Map(paths.map((path) => [moduleName(path), path]));
  const used = new Set([
    ...templates,
    ...paths.filter((path) =>
      /(?:^|\/)(?:layout|_app|\+layout|main|app)\.[jt]sx?$/.test(path),
    ),
  ]);
  for (const path of used) {
    const source = files.get(path);
    if (!source) continue;
    for (const match of source.matchAll(
      /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([@\w./~-]{1,250})["']/g,
    )) {
      const spec = match[1]!;
      const local = spec.startsWith(".")
        ? [posix.join(posix.dirname(path), spec)]
        : /^[@~]\//.test(spec)
          ? ["", "src"].map((base) =>
              posix.join(project.root, base, spec.slice(2)),
            )
          : [];
      if (!local.length)
        imports.add(
          spec
            .split("/")
            .slice(0, spec.startsWith("@") ? 2 : 1)
            .join("/"),
        );
      for (const candidate of local) {
        const resolved = modules.get(moduleName(candidate));
        if (resolved) used.add(resolved);
      }
    }
  }
  const component = /(?:^|\/)(?:components?|ui)\//;
  const traced = [...used].some((path) => component.test(path));
  const selected = traced
    ? paths.filter((path) => !component.test(path) || used.has(path))
    : paths;
  const shared = new Set<string>();
  for (const [path, body] of project.files) {
    if (!/^(?:packages|libs)\/[^/]+\/package\.json$/.test(path)) continue;
    const name = manifest(body)?.name;
    if (name && imports.has(name))
      shared.add(path.slice(0, -"package.json".length));
  }
  const all = new Map(files);
  const extra: string[] = [];
  for (const [path, body] of project.files) {
    const packageRoot = /^(?:packages|libs)\/[^/]+\//.exec(path)?.[0];
    if (
      !packageRoot ||
      !shared.has(packageRoot) ||
      files.has(path) ||
      !sourceFile(path)
    )
      continue;
    if (
      !/\.(?:css|scss|sass|less|jsx|tsx|svelte|vue|astro)$/.test(path) ||
      body.length > 1_000_000
    )
      continue;
    extra.push(path);
    all.set(path, body);
  }
  return { paths: [...selected, ...extra.sort()], files: all };
}

type Manager = NonNullable<NativeImplementation["packageManager"]>;
const managers: Record<Manager, string[]> = {
  npm: ["package-lock.json", "npm-shrinkwrap.json"],
  bun: ["bun.lock", "bun.lockb"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
};
function manifest(source: string | undefined) {
  if (!source) return null;
  try {
    const pkg = JSON.parse(source);
    if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) return null;
    return {
      name: typeof pkg.name === "string" ? pkg.name : null,
      dependencies: new Set([
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
      ]),
      manager:
        typeof pkg.packageManager === "string"
          ? (pkg.packageManager.split("@")[0] as string)
          : null,
      build:
        typeof pkg.scripts?.build === "string" &&
        Boolean(pkg.scripts.build.trim()),
    };
  } catch {
    return null;
  }
}

function manager(project: Project, prefix: string): Manager | null {
  const paths = new Set(project.paths);
  const names = Object.keys(managers) as Manager[];
  for (const base of new Set([prefix, ""])) {
    const declared = manifest(
      project.files.get(base + "package.json"),
    )?.manager;
    if (declared) return names.find((name) => name === declared) ?? null;
    const matches = names.filter((name) =>
      managers[name].some((lock) => paths.has(base + lock)),
    );
    if (matches.length) return matches.length === 1 ? matches[0]! : null;
  }
  return null;
}

const stacks: [string, string, RegExp][] = [
  [
    "Next.js",
    "next",
    /^(?:next\.config\.|(?:src\/)?app\/(?:page|layout)\.[jt]sx?$)/,
  ],
  ["Astro", "astro", /^(?:astro\.config\.|src\/pages\/index\.astro$)/],
  ["Nuxt", "nuxt", /^nuxt\.config\./],
  ["SvelteKit", "@sveltejs/kit", /^src\/routes\/\+page\.svelte$/],
  ["Gatsby", "gatsby", /^gatsby-config\./],
  ["Docusaurus", "@docusaurus/core", /^docusaurus\.config\./],
  ["Remix", "@remix-run/react", /^remix\.config\./],
  ["React Router", "@react-router/dev", /^react-router\.config\./],
  ["Angular", "@angular/core", /^angular\.json$/],
  ["Vite", "vite", /^vite\.config\./],
  ["Hugo", "hugo", /^hugo\.(toml|yaml|json)$/],
];

export function projectStack(
  project: Project,
  prefix: string,
  paths: string[],
) {
  const app = manifest(project.files.get(prefix + "package.json"));
  const relative = paths.map((path) => path.slice(prefix.length));
  const has = (pattern: RegExp) => relative.some((path) => pattern.test(path));
  const framework =
    stacks.find(
      ([, dep, marker]) => app?.dependencies.has(dep) || has(marker),
    )?.[0] ??
    (has(/^(?:docs\/|public\/)?index\.html?$/) ? "Static HTML" : "Unknown");
  const rules: [string, RegExp][] = [
    ["App Router", /^(?:src\/)?app\/(?:.*\/)?page\.(?:[jt]sx?|mdx?)$/],
    ["Pages Router", /^(?:src\/)?pages\//],
    ["SvelteKit routes", /^src\/routes\/.*\+page\./],
    ["File routes", /^app\/routes\//],
  ];
  const mode = rules
    .filter(([, pattern]) => has(pattern))
    .map(([name]) => name);
  const routing =
    framework === "Static HTML"
      ? "Static files"
      : app?.dependencies.has("react-router-dom") && framework !== "Next.js"
        ? "React Router"
        : mode.join(" + ") ||
          (app?.dependencies.has("vue-router") ? "Vue Router" : "Unknown");
  const packageManager = manager(project, prefix);
  const buildCommand =
    app?.build && packageManager ? packageManager + " run build" : null;
  return { framework, packageManager, buildCommand, routing };
}
