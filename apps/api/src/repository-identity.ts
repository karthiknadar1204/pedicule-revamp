import { normalizeWebsite, type RepositoryIdentity } from "@repo/contracts";
import { fileRoute, publicPath } from "./native/routes";
import { repositoryEvidence } from "./setup-github-recovery";

type Inspection = {
  site: string;
  brand: string;
  pages: {
    url: string;
    title: string | null;
    headings: string[];
    links: string[];
  }[];
  assets: string[];
  deployments: string[];
  homepage: string | null;
  files: ReadonlyMap<string, string>;
  paths: string[];
  truncated?: boolean;
};

const maximumApps = 24;
const marker =
  /^(?:(.*?)\/)?(?:(?:next|astro|svelte|nuxt|vite|remix|gatsby)\.config\.[cm]?[jt]s|vercel\.json|netlify\.toml)$/;
const entry =
  /^(?:(.*?)\/)??(?:src\/)?(?:app\/(?:\([^)]+\)\/)?(?:page|layout)\.[jt]sx?|pages\/index\.(?:[jt]sx?|astro|vue)|routes\/\+page\.svelte|App\.[jt]sx?)$/;
const conventional =
  /^(?:apps|packages)\/(?:web|site|www|landing|marketing|frontend)$/;
const ignored =
  /(?:^|\/)(?:\.[^/]+|node_modules|fixtures|examples?|tests?|__tests__|vendor|coverage|dist|build|out)\/|\.(?:spec|test)\.[^.]+$/i;

function applicationRoots(paths: string[]) {
  const roots = new Set<string>();
  const staticRoots: string[] = [];
  for (const path of paths) {
    const match = marker.exec(path) ?? entry.exec(path);
    if (match) roots.add(match[1] ?? "");
    if (roots.size > maximumApps) break;
    if (/^(?:[^/]+\/)*index\.html?$/.test(path))
      staticRoots.push(path.replace(/(?:^|\/)(?:public\/)?index\.html?$/, ""));
  }
  for (const name of staticRoots.sort((a, b) => a.length - b.length)) {
    if (roots.size > maximumApps) break;
    if (
      ![...roots].some(
        (root) => !root || name === root || name.startsWith(root + "/"),
      )
    )
      roots.add(name);
  }
  if (!roots.size) roots.add("");
  return [...roots].sort((a, b) => b.length - a.length || a.localeCompare(b));
}

function words(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function website(site: string) {
  const root = normalizeWebsite(site);
  if (!root) throw new TypeError("Invalid website");
  const host = root.hostname.replace(/^www\./, "");
  const prefix = root.pathname.replace(/\/+$/, "");
  function route(value: string | null) {
    const url = value && normalizeWebsite(value);
    if (!url || url.hostname.replace(/^www\./, "") !== host) return null;
    const path = url.pathname.replace(/\/+$/, "");
    if (path === prefix) return "/";
    return path.startsWith(prefix + "/") ? path.slice(prefix.length) : null;
  }
  return { route, host, root };
}

function siteSignals(input: Inspection) {
  const { route, host, root } = website(input.site);
  const titles = new Map<string, string[]>();
  const links = new Set<string>();
  for (const page of input.pages) {
    const path = route(page.url);
    if (!path) continue;
    const labels = [page.title?.split(/ [–—|] /)[0] ?? "", ...page.headings];
    titles.set(
      path,
      labels.map(words).filter((t) => t.length >= 14),
    );
    for (const link of page.links) {
      const url = URL.parse(link, page.url);
      const target = url && route(url.href);
      if (target && target !== "/") links.add(target);
    }
  }
  return {
    host,
    root,
    route,
    titles,
    links,
    brand: words(input.brand),
    deployed: input.deployments.some((url) => route(url) === "/"),
    homepage: route(input.homepage) === "/",
  };
}

type Site = ReturnType<typeof siteSignals>;
const address =
  /(?:\b(?:metadataBase|canonical|site(?:_?url)?|hostname|baseUrl|origin|domain|homepage|og:url)\b["'`]?\s*[:=]\s*(?:new URL\(\s*)?|\brel=["']canonical["'][^>]*?\bhref\s*=\s*)["'`](https?:\/\/[^"'\s`<>]+)["'`]/gi;
const sourcePath = /\.(?:[cm]?[jt]sx?|svelte|astro|vue|html?|json|mdx|toml)$/i;

function inspect(input: Inspection, site: Site, root: string, paths: string[]) {
  const prefix = root ? root + "/" : "";
  const routes = new Set<string>();
  const navigation = new Set<string>();
  let domain = false;
  let foreign = false;
  function declared(value: string) {
    const url = normalizeWebsite(value);
    if (!url) return;
    if (site.route(url.href) !== null) domain = true;
    if (url.hostname.replace(/^www\./, "") !== site.host) foreign = true;
  }
  const source: string[] = [];
  const evidence = repositoryEvidence(input.assets, {
    paths,
    truncated: !!input.truncated,
  });
  for (const path of paths) {
    const relative = path.slice(prefix.length);
    const page = fileRoute(relative);
    if (page && !page.dynamic) routes.add(page.base);
    const body = input.files.get(path);
    if (!body) continue;
    if (/^(?:public\/)?CNAME$/.test(relative)) {
      declared(body.trim());
      continue;
    }
    if (
      !sourcePath.test(relative) ||
      /(?:^|\/)(?:api|node_modules|auth|admin)\/|(?:^|\/)(?:package(?:-lock)?|tsconfig)\.json$/i.test(
        relative,
      )
    )
      continue;
    for (const [, url] of body.matchAll(address)) {
      declared(url!);
    }
    for (const [, path] of body.matchAll(
      /\b(?:href|to)\s*(?:=|:)\s*\{?\s*["'`](\/[^"'`$\s?#]{1,300})/gi,
    )) {
      const relativeLink = publicPath(
        site.route(URL.parse(path!, site.root)?.href ?? null) ?? path!,
      );
      if (relativeLink && site.links.has(relativeLink))
        navigation.add(relativeLink);
    }
    source.push(words(body.replace(/<[^<>]{1,512}>/g, " ")));
  }
  const text = " " + source.join("  ") + " ";
  const has = (term: string) => text.includes(" " + term + " ");
  const branded = site.brand.length >= 3 && has(site.brand);
  const matchedRoutes = [...routes].filter((path) => site.titles.has(path));
  const copy = matchedRoutes.filter((path) =>
    site.titles.get(path)?.some((title) => title !== site.brand && has(title)),
  );
  const distinctive = matchedRoutes.some(
    (path) => path.length > 20 && path.includes("-"),
  );
  const content =
    branded &&
    copy.length > 0 &&
    (copy.length >= 2 ||
      distinctive ||
      navigation.size >= 2 ||
      evidence.found > 0);
  const signals: string[] = [];
  if (domain) signals.push("The configured domain matches the website.");
  if (branded) signals.push("The application contains the product name.");
  if (matchedRoutes.length)
    signals.push(
      matchedRoutes.length +
        " matching public " +
        (matchedRoutes.length === 1 ? "route." : "routes."),
    );
  if (copy.length)
    signals.push(
      copy.length +
        " " +
        (copy.length === 1 ? "route" : "routes") +
        " with matching titles or headings.",
    );
  if (navigation.size)
    signals.push(
      navigation.size +
        " matching navigation " +
        (navigation.size === 1 ? "link." : "links."),
    );
  if (evidence.verdict === "match") signals.push("The public assets match.");
  const positive = domain || content || evidence.verdict === "match";
  const conflict = foreign && !domain;
  return {
    root,
    signals,
    evidence,
    positive,
    conflict,
    branded,
    explicit: domain || evidence.verdict === "match",
    content,
    deploymentRoot: paths.some((path) =>
      /^(?:next\.config\.[cm]?[jt]s|netlify\.toml|vercel\.json)$/.test(
        path.slice(prefix.length),
      ),
    ),
  };
}

type App = ReturnType<typeof inspect>;
function select(apps: App[]) {
  const corroborated = apps.filter(
    (app) => app.positive && app.evidence.verdict !== "mismatch",
  );
  const matches = corroborated.filter((app) => app.explicit && app.content);
  if (matches.length === 1) return matches[0];
  if (corroborated.length)
    return corroborated.length === 1 ? corroborated[0] : null;
  if (apps.length === 1) return apps[0];
  const marked = apps.filter((app) => app.deploymentRoot);
  const top = marked.find((app) => app.root === "");
  if (top) return top;
  if (marked.length === 1) return marked[0];
  const conventionalSites = (marked.length ? marked : apps).filter((app) =>
    conventional.test(app.root),
  );
  return conventionalSites.length === 1 ? conventionalSites[0] : null;
}

export function identifyRepository(input: Inspection): RepositoryIdentity {
  const site = siteSignals(input);
  const candidates = applicationRoots(
    input.paths.filter((p) => !ignored.test(p)),
  );
  const global = repositoryEvidence(input.assets, {
    paths: input.paths,
    truncated: !!input.truncated,
  });
  const report = (
    verdict: RepositoryIdentity["verdict"],
    signals: string[],
    app?: App,
  ): RepositoryIdentity => {
    const { named, found } = app?.evidence ?? global;
    return {
      verdict,
      root: verdict === "match" ? (app?.root ?? null) : null,
      candidates: candidates.slice(0, maximumApps),
      signals,
      assets: { named, found },
    };
  };
  if (input.truncated || candidates.length > maximumApps)
    return report("unknown", ["The application listing is incomplete."]);
  if (global.verdict === "mismatch")
    return report("mismatch", [
      global.empty
        ? "The repository is empty."
        : "The website assets are missing from this repository.",
    ]);
  const grouped = new Map(candidates.map((root) => [root, [] as string[]]));
  for (const path of input.paths) {
    if (ignored.test(path)) continue;
    const root = candidates.find(
      (name) => !name || path.startsWith(name + "/"),
    );
    if (root !== undefined) grouped.get(root)!.push(path);
  }
  const apps = [...grouped].map(([root, paths]) =>
    inspect(input, site, root, paths),
  );
  const app = select(apps);
  if (!app)
    return report("ambiguous", [
      "Several applications could serve this website.",
    ]);
  const signals = app.signals;
  if (site.deployed) signals.push("A GitHub deployment matches the website.");
  if (site.homepage)
    signals.push("The repository homepage matches the website.");
  if (app.evidence.verdict === "mismatch")
    return report(
      "mismatch",
      ["The application does not contain the website assets."],
      app,
    );
  if (app.conflict) {
    signals.push("The application declares another domain.");
    return report(
      app.positive || site.deployed ? "unknown" : "mismatch",
      signals,
      app,
    );
  }
  if (app.positive || site.deployed || (site.homepage && app.branded))
    return report("match", signals, app);
  return report(
    "unknown",
    [...signals, "More evidence is needed to identify the website."],
    app,
  );
}
