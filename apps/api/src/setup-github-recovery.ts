import {
  setupRepository,
  type SetupRepository,
  type SetupRepositoryOption,
} from "@repo/contracts";
import { WorkspaceError } from "@repo/db";
import { websiteHome } from "worker/website";
import {
  type githubApp,
  repositoryFiles,
  repositoryPaths,
  reuseInstallation,
} from "./setup-github-client";

type App = NonNullable<ReturnType<typeof githubApp>>;
type Selection = Omit<SetupRepository, "branch" | "sha" | "canPublish">;
type Files = { paths: string[]; truncated: boolean };
type Evidence = {
  verdict: "match" | "unknown" | "mismatch";
  named: number;
  found: number;
  empty: boolean;
};
type Candidate = { repository: SetupRepository; evidence: Evidence };
export type RepositoryRecovery = Evidence & {
  replacement: SetupRepository | null;
  matches: SetupRepositoryOption[];
};

const minimumFiles = 3;
const alternativeLimit = 15;
const generic =
  /^(?:(?:favicon|icon|logo)\.(?:svg|png)|favicon\.ico|(?:apple-icon|apple-touch-icon|opengraph-image|twitter-image|og|og-image)\.png|(?:manifest|site)\.webmanifest|(?:robots|llms)\.txt)$/i;
const media =
  /\.(?:avif|gif|ico|jpe?g|mp4|pdf|png|svg|txt|webm|webmanifest|webp|woff2?)$/i;
const fingerprint = /[.-][\w-]{8,}\.(?:woff2?|png|jpe?g|svg|webp|avif)$/;
const generated =
  /^(?:api|cdn-cgi|wp-content|wp-includes)\/|(?:^|\/)[\da-f]{16,}[./]|_hu_?[\da-f]{8,}/i;

function assetPath(raw: string, root: URL, folder: string) {
  const target = new URL(raw.replaceAll("&amp;", "&"), root);
  const optimized =
    /\/_(?:next|vercel)\/image$/i.test(target.pathname) &&
    target.searchParams.get("url");
  const source = optimized
    ? new URL(optimized.split(/[?,\s]/)[0]!, root)
    : target;
  if (source.host !== root.host || !source.pathname.startsWith(folder)) return;
  const path = decodeURIComponent(source.pathname.slice(folder.length));
  if (
    !media.test(path) ||
    generic.test(path) ||
    generated.test(path) ||
    fingerprint.test(path) ||
    /^(?:_next|assets)\//.test(path)
  )
    return;
  return path;
}

export function homepageAssets({ url, html }: { url: string; html: string }) {
  const root = new URL(url);
  const folder = root.pathname.replace(/\/?$/, "/");
  const paths = new Set<string>();
  const attributes = /\b(?:href|content|src(?:set)?)\s*=\s*["']([^"'#\s,]+)/gi;
  for (const [, raw] of html.slice(0, 400_000).matchAll(attributes)) {
    try {
      const path = assetPath(raw!, root, folder);
      if (path) paths.add(path);
    } catch {
      continue;
    }
  }
  return [...paths];
}

export function repositoryEvidence(assets: string[], files: Files): Evidence {
  const missing = new Set(assets);
  const named = missing.size;
  for (const path of files.paths) {
    if (!missing.size) break;
    missing.delete(path);
    for (
      let slash = path.indexOf("/");
      slash >= 0;
      slash = path.indexOf("/", slash + 1)
    ) {
      missing.delete(path.slice(slash + 1));
    }
  }
  const found = named - missing.size;
  const empty = !files.truncated && files.paths.length === 0;
  const evidence = { named, found, empty };
  if (empty) return { ...evidence, verdict: "mismatch" };
  if (named >= minimumFiles) {
    if (found / named >= 0.5) return { ...evidence, verdict: "match" };
    if (!files.truncated && found / named < 0.15)
      return { ...evidence, verdict: "mismatch" };
  }
  return { ...evidence, verdict: "unknown" };
}

export function alternatives(
  current: Selection,
  used: number[],
  options: SetupRepositoryOption[],
) {
  const taken = new Set([...used, current.repositoryId]);
  const candidates: SetupRepositoryOption[] = [];
  for (const option of options) {
    if (
      option.installationId !== current.installationId ||
      taken.has(option.repositoryId)
    )
      continue;
    taken.add(option.repositoryId);
    candidates.push(option);
    if (candidates.length === alternativeLimit) break;
  }
  return candidates;
}

export function chooseRepository(
  current: Evidence,
  alternatives: Candidate[],
): RepositoryRecovery {
  const candidates =
    current.verdict === "mismatch"
      ? alternatives.filter((c) => c.evidence.verdict === "match")
      : [];
  const choice = candidates.length === 1 ? candidates[0] : undefined;
  const matches = candidates.map(
    ({ repository: { installationId, repositoryId, fullName } }) => ({
      installationId,
      repositoryId,
      fullName,
    }),
  );
  return {
    ...(choice?.evidence ?? current),
    replacement: choice?.repository ?? null,
    matches,
  };
}

async function discover(
  app: App,
  current: Selection,
  used: number[],
  assets: string[],
  evidence: Evidence,
) {
  if (evidence.verdict !== "mismatch" || assets.length < minimumFiles)
    return chooseRepository(evidence, []);
  const options = alternatives(
    current,
    used,
    await reuseInstallation(app, current),
  );
  const candidates: Candidate[] = [];
  for (let start = 0; start < options.length; start += 3) {
    const batch = await Promise.all(
      options.slice(start, start + 3).map(async (option) => {
        try {
          const { paths, truncated, ...head } = await repositoryPaths(
            app,
            option,
            current,
          );
          const repository = setupRepository.parse({
            ...current,
            ...option,
            ...head,
          });
          return {
            repository,
            evidence: repositoryEvidence(assets, { paths, truncated }),
          };
        } catch (error) {
          if (
            error instanceof WorkspaceError &&
            ["GITHUB_ACCESS", "GITHUB_EMPTY"].includes(error.code)
          )
            return null;
          throw error;
        }
      }),
    );
    for (const candidate of batch) if (candidate) candidates.push(candidate);
  }
  return chooseRepository(evidence, candidates);
}

function assetsFor(site: string) {
  return websiteHome(site)
    .then(homepageAssets)
    .catch(() => []);
}

export async function findSiteRepository(
  app: App,
  site: string,
  current: Selection,
  used: number[],
): Promise<RepositoryRecovery> {
  const assets = await assetsFor(site);
  return discover(
    app,
    current,
    used,
    assets,
    repositoryEvidence(assets, { paths: [], truncated: false }),
  );
}

export async function recoverRepository(
  app: App,
  site: string,
  current: SetupRepository,
  used: number[],
): Promise<RepositoryRecovery> {
  const [assets, files] = await Promise.all([
    assetsFor(site),
    repositoryFiles(app, current).catch((error) => {
      if (error instanceof WorkspaceError && error.code === "GITHUB_EMPTY")
        return { paths: [], truncated: false };
      throw error;
    }),
  ]);
  return discover(
    app,
    current,
    used,
    assets,
    repositoryEvidence(assets, files),
  );
}
