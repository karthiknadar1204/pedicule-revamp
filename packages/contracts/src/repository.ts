import { z } from "zod/mini";
import { normalizeWebsite } from "./sites";
import { item } from "./text";

const names = z.array(item(300)).check(z.maxLength(12));
export const repositoryReport = z.strictObject({
  status: z.enum(["ready", "blog_required", "attention", "unrelated"]),
  reason: item(240),
  framework: item(80),
  packageManager: item(80),
  root: item(300),
  layout: item(80),
  format: item(80),
  directory: z.nullable(item(300)),
  styling: item(120),
  metadata: item(120),
  media: z.nullable(item(300)),
  validation: names,
  deployment: item(100),
  protectedBranch: z.boolean(),
  identity: names,
  conflicts: names,
  reservedSections: z.optional(z.array(item(300))),
  sections: z.optional(
    z
      .array(
        z.strictObject({
          index: item(300),
          examples: names,
          structuredData: names,
        }),
      )
      .check(z.maxLength(8)),
  ),
  confirmedHeadings: z.optional(
    z
      .array(z.strictObject({ url: item(2048), heading: item(240) }))
      .check(z.maxLength(24)),
  ),
  store: z.optional(
    z.strictObject({
      path: item(300),
      pattern: item(2048),
      titleKey: item(80),
      slugKey: item(80),
      bodyKey: item(80),
      verifiedSlugs: z.int().check(z.positive()),
    }),
  ),
});
export type RepositoryReport = z.infer<typeof repositoryReport>;

type Input = {
  paths: string[];
  files: Record<string, string>;
  hostname: string;
  brand: string;
  homepage: string | null;
  protectedBranch: boolean;
  truncated: boolean;
  deploymentUrls: string[];
  siteAssets?: string[];
  sitePages?: {
    url: string;
    title: string | null;
    headings: string[];
    purpose?: string;
  }[];
  store?: RepositoryReport["store"];
};

const ignore =
  /(^|\/)(node_modules|vendor|dist|build|out|target|coverage|fixtures|examples?|tests?|__tests__|\.\.?|\.(?!github\/)[^/]*)(\/|$)/i;
const sensitive =
  /secret|credential|service[-_]?account|adminsdk|private[-_]?key|token|passw(or)?d|\.env|gh[pousr]_|github_pat_|\bsk-(?:proj-|live-)?[a-z0-9_-]{20}/i;
const marker =
  /(^|\/)((?:next|astro|vite|nuxt|svelte)\.config\.[cm]?[jt]s|package\.json|index\.html|(?:src\/)?(?:app\/(?:layout|page)\.[jt]sx?|pages\/index\.(?:[jt]sx?|astro|vue)|routes\/\+page\.svelte))$/;
const priority = [
  /(^|\/)(?:public\/)?CNAME$/,
  /(^|\/)(?:layout\.[jt]sx?|(?:next|astro|nuxt|vite|svelte)\.config\.[cm]?[jt]s|index\.html|pages\/index\.astro)$/,
  /(^|\/)(?:site(?:[-.]?config)?|metadata|robots|sitemap)\.(?:[cm]?[jt]sx?|txt|xml|json)$/i,
  /^(?:package\.json|(?:apps|sites|projects)\/[^/]+\/package\.json)$/,
  /(^|\/)(?:vercel\.json|netlify\.toml|wrangler\.(?:toml|jsonc?)|app\/page\.[jt]sx?|pages\/index\.[jt]sx?|App\.[jt]sx?)$/,
  /(^|\/)(?:app|pages|routes)\/(?:\((?:marketing|public|site)\)\/)?(?:research|articles|faq|about|blog|guides|resources|learn|news|stories|insights|docs|posts|products)\/(?:index|\+?page)\.(?:[jt]sx?|astro|svelte|vue)$/,
  /(^|\/)(?:app|pages|routes)\/(?:\((?:marketing|public|site)\)\/)?(?:research|articles|faq|about|blog|guides|resources|learn|news|stories|insights|docs|posts|products)\/[\w.[\]-]+(?:\/(?:index|\+?page))?\.(?:[jt]sx?|astro|svelte|vue)$/,
  /^\.github\/workflows\/[^/]+\.ya?ml$/,
  /(^|\/)(?:package\.json|(?:articles|posts|blog|resources|learn|guides|news|stories|insights)\.json|(?:blog|posts|articles)\/(?:index|page)\.[jt]sx?)$/,
];

export function safeRepositoryPath(path: string) {
  return (
    path.length <= 280 &&
    /^[\w.()[\]+@-][\w.()[\]+@/-]*$/.test(path) &&
    !path.includes("//") &&
    !ignore.test(path) &&
    !sensitive.test(path) &&
    Array.from(path.matchAll(/[a-zA-Z0-9_-]{40,}/g)).every(
      ([part]) =>
        /^[a-z0-9]{1,24}(?:-[a-z0-9]{1,24}){2,}$/.test(part) &&
        /[a-z]{3}/.test(part),
    )
  );
}

function routePairs(paths: string[]) {
  const pages = new Map<string, string>();
  for (const path of paths) {
    const match =
      /^(.*?\b(?:app|pages|routes)\/)(?:\((?:marketing|public|site)\)\/)?([\w-]+(?:\/[\w.[\]-]+)?)(?:\/(?:index|\+?page))\.(?:[jt]sx?|astro|vue|svelte)$/.exec(
        path,
      );
    if (
      !match ||
      /(?:^|\/)(?:admin|auth|account|dashboard|private|api|login|internal|session|billing|sign-in|sign-up)(?:\/|$)/.test(
        path,
      )
    )
      continue;
    pages.set(match[1] + match[2]!, path);
  }
  const result = new Set<string>();
  for (const [route, path] of pages) {
    const index = pages.get(route.slice(0, route.lastIndexOf("/")));
    if (index) {
      result.add(index);
      result.add(path);
    }
  }
  return result;
}

export function repositoryFiles(paths: string[]): string[] {
  const buckets = priority.map(() => new Set<string>());
  const safe = paths.filter(safeRepositoryPath);
  for (const path of safe) {
    const index = priority.findIndex((rule) => rule.test(path));
    if (index >= 0) buckets[index]!.add(path);
  }
  const chosen = new Set(buckets.flatMap((bucket) => [...bucket].sort()));
  if (chosen.size < 24) for (const path of routePairs(safe)) chosen.add(path);
  return [...chosen].slice(0, 24);
}

function host(value: string | null) {
  return value
    ? normalizeWebsite(value)?.hostname.replace(/^www\./, "")
    : undefined;
}

function manifest(text: string | undefined) {
  const schema = z.object({
    scripts: z.optional(z.record(z.string(), z.string())),
    dependencies: z.optional(z.record(z.string(), z.string())),
    devDependencies: z.optional(z.record(z.string(), z.string())),
    packageManager: z.optional(z.string()),
  });
  try {
    return schema.safeParse(JSON.parse(text ?? "{}")).data ?? {};
  } catch {
    return {};
  }
}

const managers = {
  bun: ["bun.lock", "bun.lockb"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
  npm: ["package-lock.json"],
};
function packageManager(
  paths: Set<string>,
  prefix: string,
  files: Record<string, string>,
) {
  for (const base of [prefix, ""]) {
    const declared = manifest(
      files[base + "package.json"],
    ).packageManager?.split("@")[0];
    if (declared && Object.hasOwn(managers, declared)) return declared;
    for (const [name, locks] of Object.entries(managers)) {
      if (locks.some((lock) => paths.has(base + lock))) return name;
    }
  }
  return "Unknown";
}

function stack(paths: string[], pkg: ReturnType<typeof manifest>) {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (
    deps.next ||
    paths.some((p) =>
      /^(next\.config\.|(src\/)?app\/(?:layout|page)\.[jt]sx?$)/.test(p),
    )
  )
    return "Next.js";
  if (
    deps.astro ||
    paths.some((p) => /^(astro\.config\.|src\/pages\/index\.astro$)/.test(p))
  )
    return "Astro";
  if (deps.nuxt || paths.some((p) => /^nuxt\.config\./.test(p))) return "Nuxt";
  if (deps["@sveltejs/kit"] || paths.includes("src/routes/+page.svelte"))
    return "SvelteKit";
  if (deps.vite || paths.some((p) => /^vite\.config\./.test(p))) return "Vite";
  if (paths.includes("index.html")) return "Static HTML";
  return "Unknown";
}

function assetMatch(paths: string[], assets: string[]) {
  const named = new Set(
    assets
      .map((a) => a.replace(/^\//, ""))
      .filter(
        (a) =>
          /\.(png|svg|jpe?g|webp|avif|woff2?)$/i.test(a) &&
          !/(^|\/)(favicon|logo|icon|apple-touch-icon|og-image)\./i.test(a),
      ),
  );
  if (named.size < 3) return false;
  const served = new Set(paths.map((p) => p.replace(/^(public|static)\//, "")));
  return (
    [...named].filter((name) => served.has(name)).length >=
    Math.max(3, named.size / 2)
  );
}

function words(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function pageIdentity(input: Input, entries: [string, string][]) {
  const routes = new Map<string, string>();
  for (const [path, source] of entries) {
    if (!/^(?:src\/)?(?:app|pages|routes)\//.test(path)) continue;
    const route = path
      .replace(/^(?:src\/)?(?:app|pages|routes)\//, "")
      .replace(/\([\w-]+\)\//g, "")
      .replace(/(?:^|\/)(?:page|index)\.[\w]+$/, "");
    routes.set("/" + route, source.toLowerCase().replace(/\s+/g, " "));
  }
  const matched = new Set<string>();
  let distinctive = false;
  for (const page of input.sitePages ?? []) {
    const url = normalizeWebsite(page.url);
    if (!url || host(url.href) !== host(input.hostname)) continue;
    const route = url.pathname.replace(/\/$/, "") || "/";
    const source = routes.get(route);
    if (!source) continue;
    const labels = [page.title?.split(/ [—|–] /)[0], ...page.headings];
    const titleMatch = labels.some(
      (label) =>
        label && label.length >= 14 && source.includes(label.toLowerCase()),
    );
    if (titleMatch) matched.add(route);
    if (
      route.length > 20 &&
      route.includes("-") &&
      (titleMatch || source.includes(route))
    )
      distinctive = true;
  }
  return matched.size >= 2 || (distinctive && matched.size > 0);
}

function inspect(
  input: Input,
  prefix: string,
  paths: string[],
  files: Record<string, string>,
) {
  const entries = paths
    .filter(
      (p) => Object.hasOwn(files, prefix + p) && !p.startsWith(".github/"),
    )
    .map((p): [string, string] => [p, files[prefix + p]!]);
  const pkg = manifest(files[prefix + "package.json"]);
  const framework = stack(paths, pkg);
  const expected = host(input.hostname);
  const sources = entries.filter(([p]) => !p.endsWith("package.json"));
  const cname = sources.some(
    ([p, body]) => p.endsWith("CNAME") && host(body.trim()) === expected,
  );
  const site = sources.some(([path, body]) => {
    if (/\.json$/.test(path)) return false;
    for (const m of body.matchAll(/https?:\/\/[^\s'"<>\x60)]+/gi)) {
      if (host(m[0]) !== expected) continue;
      const label = body.slice(Math.max(0, m.index - 80), m.index);
      if (
        /robots|sitemap/.test(path) ||
        /canonical|metadataBase|\bsite(?:Url|_url)?\b|baseUrl|origin|domain|hostname|og:url/i.test(
          label,
        )
      )
        return true;
    }
    return false;
  });
  const assets = assetMatch(paths, input.siteAssets ?? []);
  const brand = words(input.brand);
  const branded =
    brand.length >= 3 &&
    sources.some(([, value]) =>
      (" " + words(value) + " ").includes(" " + brand + " "),
    );
  const matched = branded && pageIdentity(input, sources);
  const identity = [
    ...(matched ? ["Public routes and headings match the website"] : []),
    ...(cname ? ["Custom domain matches the website"] : []),
    ...(site ? ["Website URL found in application files"] : []),
    ...(assets ? ["Public assets match the website"] : []),
    ...(branded ? ["Brand found in application files"] : []),
  ];
  return {
    prefix,
    paths,
    pkg,
    framework,
    identity,
    score:
      Number(matched) * 16 +
      Number(cname) * 8 +
      Number(site) * 4 +
      Number(assets) * 2 +
      Number(branded),
    source: sources.map(([, text]) => text).join("\n"),
  };
}

function pageSections(prefix: string, files: Record<string, string>) {
  const routes = new Map<string, { path: string; body: string }>();
  for (const [path, body] of Object.entries(files)) {
    if (!path.startsWith(prefix) || !body) continue;
    const local = path.slice(prefix.length);
    if (!/^(?:src\/)?(?:app|routes|pages)\//.test(local)) continue;
    const route = local
      .replace(/^(?:src\/)?(?:app|pages|routes)\//, "")
      .replace(/\((?:marketing|public|site)\)\//g, "")
      .replace(/(?:\/(?:index|\+?page))?\.(?:[jt]sx?|astro|svelte|vue)$/, "");
    if (route && !/[()]/.test(route)) routes.set(route, { path, body });
  }
  const sections: NonNullable<RepositoryReport["sections"]> = [];
  for (const [route, index] of routes) {
    const examples: string[] = [];
    const structuredData = new Set<string>();
    for (const [child, detail] of routes) {
      if (!child.startsWith(route + "/")) continue;
      const slug = child.slice(route.length + 1);
      if (slug.includes("/")) continue;
      const dynamic = /^\[.*\]$/.test(slug);
      const target = "/" + (dynamic ? route + "/" : child);
      const linked = [
        ...index.body.matchAll(/["'\x60](\/[^"'\x60?#\s]*)/g),
      ].some(([, path]) =>
        dynamic
          ? path!.startsWith(target)
          : path!.replace(/\/$/, "") === target,
      );
      if (!linked) continue;
      const types = [
        ...detail.body.matchAll(/["']@type["']\s*:\s*["'](\w{1,60})["']/g),
      ].map((match) => match[1]!);
      if (
        !types.some((value) =>
          /Article$|^(?:BlogPosting|Dataset|HowTo|Report)$/.test(value),
        ) &&
        !/<article\b|\barticleBody\b/i.test(detail.body) &&
        !/^(?:blog|articles|posts|guides|news|stories|insights)$/.test(route)
      )
        continue;
      for (const type of types) structuredData.add(type);
      examples.push(detail.path);
    }
    if (examples.length)
      sections.push({
        index: index.path,
        examples: examples.slice(0, 3),
        structuredData: [...structuredData].slice(0, 12),
      });
  }
  return sections.slice(0, 8);
}

function articleLayout(
  prefix: string,
  paths: string[],
  files: Record<string, string>,
  store: RepositoryReport["store"],
) {
  const groups = new Map<string, { format: string; count: number }>();
  const conflicts = new Set<string>();
  for (const path of paths) {
    const route = path
      .replace(/^(?:src\/)?(?:app|pages|routes)\//, "")
      .replace(/\([\w-]+\)\//g, "");
    const article =
      /^((?:src\/)?(?:(?:content|data|pages|app|routes)\/)?(?:blog|articles|_?posts|news|guides|resources|learn|stories|insights))\/(?:[^/]+\/)*[^/]+\.(mdx?|markdown|html)$/.exec(
        path,
      );
    if (article && !/\/(?:_?index|README)\.[^.]+$/i.test(path)) {
      const folder = article[1]!;
      const count = groups.get(folder)?.count ?? 0;
      groups.set(folder, {
        format:
          article[2] === "mdx"
            ? "MDX"
            : article[2] === "html"
              ? "HTML"
              : "Markdown",
        count: count + 1,
      });
    }
    if (
      /^(?:src\/)?(?:data|content)\/(?:posts|articles|blog|resources|learn|guides|news|stories|insights)\.json$/.test(
        path,
      )
    ) {
      const value = files[prefix + path];
      if (!value) continue;
      try {
        const posts = JSON.parse(value);
        if (
          Array.isArray(posts) &&
          posts.length &&
          posts.every(
            (p) =>
              typeof p?.title === "string" &&
              typeof p.slug === "string" &&
              typeof (p.content ?? p.body) === "string",
          )
        ) {
          groups.set(path.slice(0, path.lastIndexOf("/")), {
            format: "JSON",
            count: posts.length,
          });
        }
      } catch {
        continue;
      }
    }
    if (/^(?:blog(?:[./]|$)|\[\[?\.\.\.)/.test(route))
      conflicts.add(prefix + path);
  }
  const sections = pageSections(prefix, files);
  const pages = sections.find(
    (section) =>
      !section.structuredData.includes("Dataset") ||
      section.structuredData.some(
        (type) => type.endsWith("Article") || type === "BlogPosting",
      ),
  );
  const [folder, info] =
    [...groups].sort((a, b) => b[1].count - a[1].count)[0] ?? [];
  const directory = store
    ? store.path.split("/").slice(0, -1).join("/") || "."
    : folder
      ? prefix + folder
      : (pages?.index.split("/").slice(0, -1).join("/") ?? null);
  const collisions = [...conflicts].filter(
    (p) => !directory || /\/route\.[jt]s$|\[\[?\.\.\./.test(p),
  );
  return {
    directory,
    ...(store && { store }),
    ...(sections.length && { sections }),
    format: store
      ? store.path.endsWith(".json")
        ? "JSON"
        : store.path.endsWith(".mdx")
          ? "MDX"
          : store.path.endsWith(".md") || store.path.endsWith(".markdown")
            ? "Markdown"
            : store.path.endsWith(".html")
              ? "HTML"
              : "Code collection"
      : (info?.format ?? (pages ? "Page routes" : "None detected")),
    conflicts: collisions.slice(0, 12),
  };
}

function deployment(
  paths: string[],
  files: Record<string, string>,
  urls: string[],
) {
  const workflows = Object.entries(files).filter(
    ([path, source]) =>
      path.startsWith(".github/workflows/") &&
      /\bdeploy(?:ment)?\b/i.test(source),
  );
  const automatic = workflows.some(([, source]) => /\bpush\b/.test(source));
  if (
    !automatic &&
    workflows.some(([, source]) => /workflow_dispatch/.test(source))
  )
    return "Manual";
  const providers = urls.map((u) => host(u) ?? "");
  if (
    providers.some((h) => h.endsWith(".vercel.app")) ||
    paths.includes("vercel.json")
  )
    return "Vercel";
  if (
    providers.some((h) => h.endsWith(".netlify.app")) ||
    paths.includes("netlify.toml")
  )
    return "Netlify";
  if (
    providers.some((h) => h.endsWith(".pages.dev")) ||
    paths.some((p) => /^wrangler\./.test(p))
  )
    return "Cloudflare";
  if (providers.some((h) => h.endsWith(".github.io"))) return "GitHub Pages";
  if (automatic) return "GitHub Actions";
  if (providers.some(Boolean)) return "GitHub deployments";
  return "Unknown";
}

export function analyzeRepository(input: Input): RepositoryReport {
  const tree = [...new Set(input.paths.filter(safeRepositoryPath))];
  const files = Object.fromEntries(
    repositoryFiles(tree).map((path) => [
      path,
      input.files[path]?.slice(0, 65536) ?? "",
    ]),
  );
  const prefixes = new Set<string>();
  for (const p of tree) {
    const match = marker.exec(p);
    if (!match) continue;
    const prefix = p.slice(0, -match[2]!.length);
    if (
      match[2] === "index.html" &&
      /(^|\/)(?:public|blog|posts|articles|news|guides|resources|learn|stories|insights)\//.test(
        prefix,
      )
    )
      continue;
    prefixes.add(prefix);
  }
  if (!prefixes.size) prefixes.add("");
  const roots = [...prefixes].slice(0, 24).sort((a, b) => b.length - a.length);
  const grouped = new Map(roots.map((root) => [root, [] as string[]]));
  for (const p of tree) {
    const root = roots.find((r) => p.startsWith(r));
    if (root !== undefined) grouped.get(root)!.push(p.slice(root.length));
  }
  const candidates = [...grouped].map(([prefix, paths]) =>
    inspect(input, prefix, paths, files),
  );
  const sites = candidates.filter((c) => c.framework !== "Unknown");
  const [best, other] = (sites.length ? sites : candidates).sort(
    (a, b) => b.score - a.score,
  );
  const { prefix, framework, pkg, paths, source, identity, score } = best!;
  const domain = host(input.hostname);
  const deployed =
    domain && input.deploymentUrls.some((u) => host(u) === domain);
  const home = domain && host(input.homepage) === domain;
  if (deployed) identity.push("Deployment URL matches the website");
  if (home) identity.push("Repository homepage matches the website");
  const store = input.store?.path.startsWith(prefix) ? input.store : undefined;
  const blog = articleLayout(prefix, paths, files, store);
  const publicLabels = (input.sitePages ?? []).flatMap(({ url, headings }) => {
    if (host(url) !== domain) return [];
    return headings
      .filter((label) => label.length >= 10 && label.length <= 240)
      .map((heading) => ({ url, heading }));
  });
  const application = words(
    Object.entries(input.files)
      .filter(
        ([path]) =>
          path.startsWith(prefix) &&
          safeRepositoryPath(path) &&
          /\.(?:html|mdx?|[mc]?[jt]sx?|astro|vue|svelte)$/i.test(path),
      )
      .map(([, body]) => body)
      .join("\n"),
  );
  const confirmedHeadings = publicLabels
    .filter(
      ({ heading }) =>
        words(heading).length >= 10 && application.includes(words(heading)),
    )
    .slice(0, 24);
  const staged = deployment(
    [...paths, ...tree.filter((p) => !p.includes("/"))],
    files,
    input.deploymentUrls,
  );
  const metadata =
    /generateMetadata|metadataBase|export const metadata|export const meta\b/.test(
      source,
    )
      ? "Framework metadata"
      : /<meta\b/i.test(source)
        ? "HTML meta tags"
        : blog.format === "MDX" || blog.format === "Markdown"
          ? "Markdown front matter"
          : "Unknown";
  const styling = [
    ...(pkg.devDependencies?.tailwindcss ||
    pkg.dependencies?.tailwindcss ||
    paths.some((p) => /^tailwind\.config/.test(p))
      ? ["Tailwind CSS"]
      : []),
    ...(paths.some((p) => /(^|\/)components\/ui\//.test(p))
      ? ["UI components"]
      : []),
    ...(paths.some((p) => /\.module\.s?css$/.test(p))
      ? ["CSS Modules"]
      : paths.some((p) => /\.s?css$/.test(p))
        ? ["CSS"]
        : []),
  ];
  const media = [
    "public/images",
    "public/media",
    "public/assets",
    "public",
    "static",
    "src/assets",
    "images",
    "assets",
  ].find((dir) =>
    paths.some(
      (p) =>
        p.startsWith(dir + "/") &&
        /\.(png|svg|gif|jpe?g|webp|avif|mp4)$/i.test(p),
    ),
  );
  const validation = [
    "build",
    "lint",
    "check",
    "typecheck",
    "check-types",
    "test",
  ].filter((key) => pkg.scripts?.[key]);
  if (tree.some((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p)))
    validation.push("GitHub Actions");
  function report(
    status: RepositoryReport["status"],
    reason: string,
  ): RepositoryReport {
    return repositoryReport.parse({
      status,
      reason,
      framework,
      packageManager: packageManager(new Set(tree), prefix, files),
      root: prefix.slice(0, -1) || ".",
      layout:
        prefixes.size > 1 ||
        tree.includes("pnpm-workspace.yaml") ||
        tree.includes("turbo.json")
          ? "Monorepo"
          : "Single site",
      ...blog,
      ...(confirmedHeadings.length && { confirmedHeadings }),
      styling: styling.join(", ") || "Unknown",
      metadata,
      media: media ? prefix + media : null,
      validation,
      deployment: staged,
      protectedBranch: input.protectedBranch,
      identity,
    });
  }
  if (input.truncated || prefixes.size > 24)
    return report(
      "attention",
      "The repository listing is incomplete. Verify the application directory.",
    );
  if (
    !domain ||
    (score < 2 &&
      !deployed &&
      !(home && score === 1 && input.sitePages?.length))
  )
    return report(
      "unrelated",
      "Could not match this repository to the verified website. Choose the repository that serves the domain.",
    );
  if (other?.score === score)
    return report(
      "attention",
      "Multiple applications match. Confirm which application serves the site.",
    );
  if (framework === "Unknown")
    return report(
      "attention",
      "The publishing framework could not be identified.",
    );
  if (input.protectedBranch)
    return report(
      "attention",
      "Review branch protection and required checks before automatic publishing.",
    );
  if (blog.conflicts.length)
    return report(
      "attention",
      "An existing route could conflict with new articles. Review the routes before publishing.",
    );
  if (staged === "Manual" || staged === "Unknown")
    return report(
      "attention",
      "Confirm that changes on the default branch deploy automatically.",
    );
  if (!blog.directory)
    return report(
      "blog_required",
      blog.sections?.length
        ? "A specialist collection exists. Check its scope before adding a section for general articles."
        : "A native blog needs to be added before publishing.",
    );
  return report(
    "ready",
    "An existing article collection and deployment were detected.",
  );
}
