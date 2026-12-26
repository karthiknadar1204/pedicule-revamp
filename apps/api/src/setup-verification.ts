import { isDeepStrictEqual } from "node:util";
import {
  chooseSearchProperty,
  type GooglePropertySetup,
  type GoogleVerification,
  type VerificationDestination,
} from "@repo/contracts";
import {
  WorkspaceError,
  type googleService,
  type setupService,
} from "@repo/db";
import {
  checkSetupScopes,
  confirmVerification,
  googleProperties,
  verificationBody,
  verificationFile,
} from "@repo/google";
import { load } from "cheerio";
import { websiteHome } from "worker/website";
import {
  githubApp,
  githubRequest,
  commitVerification,
  repositoryPaths,
} from "./setup-github-client";
import { googleAccess, publicText } from "./setup-google";
import type { Reporting } from "./google-routes";

type Setup = ReturnType<typeof setupService>;
type Store = ReturnType<typeof googleService>;

export function servedAssets({ url, html }: { url: string; html: string }) {
  const base = new URL(url.replace(/\/+$/, "") + "/");
  const $ = load(html.slice(0, 400000));
  const files = new Set<string>();
  for (const element of $("[src],[href]")) {
    const raw = $(element).attr("src") ?? $(element).attr("href");
    const target = raw && URL.parse(raw, base);
    if (
      !target ||
      target.host !== base.host ||
      !target.pathname.startsWith(base.pathname) ||
      !/\.(?:png|jpe?g|gif|svg|webp|ico|txt|xml|webmanifest|json|woff2?)$/i.test(
        target.pathname,
      )
    )
      continue;
    try {
      files.add(
        decodeURIComponent(target.pathname.slice(base.pathname.length)),
      );
    } catch {
      continue;
    }
  }
  return [...files];
}

export function verificationPath(
  root: string,
  paths: string[],
  assets: string[],
  file: string,
) {
  verificationBody(file);
  const prefix = root ? root + "/" : "";
  if (!/^(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)*$/.test(prefix)) return null;
  const scoped = paths
    .filter((p) => p.startsWith(prefix))
    .map((p) => p.slice(prefix.length));
  const names = new Set(assets);
  const hits = new Map<string, string | null>();
  for (const path of scoped) {
    for (let i = 0; i < path.length;) {
      const name = path.slice(i);
      if (names.has(name))
        hits.set(name, hits.has(name) ? null : path.slice(0, i));
      const slash = path.indexOf("/", i);
      if (slash === -1) break;
      i = slash + 1;
    }
  }
  const directories = new Map<string, number>();
  for (const directory of hits.values()) {
    if (
      directory === null ||
      /(?:^|\/)(?:app|pages)\/$/.test(directory) ||
      !/^(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)*$/.test(directory)
    )
      continue;
    directories.set(directory, (directories.get(directory) ?? 0) + 1);
  }
  if (hits.size && !directories.size) return null;
  const [best, other] = [...directories.entries()].sort((a, b) => b[1] - a[1]);
  if (best && other && best[1] === other[1]) return null;
  const usesPublic = scoped.some(
    (p) =>
      p.startsWith("public/") ||
      /^(?:next|vite|astro|nuxt)\.config\.[cm]?[jt]s$/.test(p),
  );
  return prefix + (best?.[0] ?? (usesPublic ? "public/" : "")) + file;
}

export function confirmDestination(
  expected: VerificationDestination,
  confirmed: VerificationDestination,
) {
  if (!isDeepStrictEqual(expected, confirmed))
    throw new WorkspaceError(409, "GITHUB_CHANGED");
}

async function placement(
  setup: Setup,
  actorId: string,
  site: string,
  file: string,
  input: GooglePropertySetup,
  store: Store,
): Promise<GoogleVerification> {
  const url = site.replace(/\/+$/, "") + "/" + file;
  const manual = { status: "manual", url, file, destination: null } as const;
  const { setup: state } = await setup.current();
  const repo = state.repository;
  const review = state.repositoryReview;
  const inspection = review?.inspection;
  const app = githubApp(process.env);
  if (
    !app ||
    !repo ||
    !repo.canPublish ||
    repo.ownerId !== actorId ||
    state.githubJob ||
    review?.verdict !== "match" ||
    !inspection ||
    inspection.identity.verdict !== "match" ||
    inspection.identity.root === null ||
    inspection.sha !== repo.sha ||
    inspection.site !== site
  )
    return manual;
  const root = inspection.identity.root;
  const folder = new URL(site).pathname !== "/";
  const [tree, assets] = await Promise.all([
    githubRequest(() => repositoryPaths(app, repo, repo)),
    folder
      ? setup
          .repositoryInputs()
          .then(({ exclusions }) => websiteHome(site, undefined, exclusions))
          .then(servedAssets)
          .catch(() => [])
      : [],
  ]);
  if (
    !tree.canPublish ||
    tree.truncated ||
    tree.fullName !== repo.fullName ||
    tree.sha !== repo.sha ||
    tree.branch !== repo.branch
  )
    return manual;
  const path = verificationPath(root, tree.paths, assets, file);
  if (!path) return manual;
  const waiting = { status: "waiting", url, file, destination: null } as const;
  if (tree.paths.includes(path)) return waiting;
  const destination = {
    repository: repo.fullName,
    branch: repo.branch,
    file: path,
    sha: repo.sha,
  };
  if (!input.confirmation) return { status: "review", url, file, destination };
  confirmDestination(destination, input.confirmation);
  const [latest, access] = await Promise.all([setup.current(), store.status()]);
  if (
    !latest.verified ||
    latest.site !== site ||
    !isDeepStrictEqual(state.repository, latest.setup.repository) ||
    latest.setup.githubJob ||
    !isDeepStrictEqual(review, latest.setup.repositoryReview) ||
    !access.grants.some(
      (g) => g.id === input.grantId && g.setupAccess && !g.reconnect,
    ) ||
    access.links.some((l) => l.property.service === "search")
  )
    throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
  const sha = await githubRequest(() => commitVerification(app, repo, path));
  await setup.bind({ ...repo, sha }, { expected: repo });
  return waiting;
}

export async function setupSearchProperty(
  store: Store,
  setup: Setup,
  config: Reporting,
  actorId: string,
  input: GooglePropertySetup,
  enabled: boolean,
): Promise<GoogleVerification> {
  const [{ site, verified }, { grants, links }] = await Promise.all([
    setup.current(),
    store.status(),
  ]);
  const grant = grants.find(
    (g) =>
      g.id === input.grantId && g.services.includes("search") && !g.reconnect,
  );
  if (!grant || site !== input.siteUrl)
    throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
  const url = site.replace(/\/+$/, "") + "/";
  const ready = {
    status: "ready",
    file: null,
    url,
    destination: null,
  } as const;
  const linked = links.find((l) => l.property.service === "search");
  if (linked && linked.grantId !== grant.id)
    throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
  return googleAccess(
    store,
    config,
    grant.id,
    "search",
    false,
    async (token): Promise<GoogleVerification> => {
      const properties = await googleProperties(token, "search");
      const selected = chooseSearchProperty(
        site,
        properties,
        linked?.property.id ?? null,
      );
      if (selected) {
        if (linked?.property.id !== selected.id)
          await store.link(grant.id, selected, linked?.id);
        return ready;
      }
      if (!verified || !enabled || !grant.setupAccess || linked)
        return { status: "manual", url, file: null, destination: null };
      await checkSetupScopes(token);
      const file = await verificationFile(token, url);
      const body = await publicText(new URL(url + file), 4096).catch(() => "");
      if (body.trim() !== verificationBody(file)) {
        if (input.waitingFor === file)
          return {
            status: "waiting",
            url: url + file,
            file,
            destination: null,
          };
        return placement(setup, actorId, site, file, input, store);
      }
      const [latest, access] = await Promise.all([
        setup.current(),
        store.status(),
      ]);
      if (
        !latest.verified ||
        latest.site !== site ||
        !access.grants.some(
          (g) => g.id === grant.id && g.setupAccess && !g.reconnect,
        ) ||
        access.links.some((l) => l.property.service === "search")
      )
        throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
      await confirmVerification(token, url);
      const listed = (await googleProperties(token, "search")).find(
        (p) => p.id === url,
      );
      if (!listed)
        return { status: "waiting", url: url + file, file, destination: null };
      await store.link(grant.id, listed);
      return ready;
    },
  );
}
