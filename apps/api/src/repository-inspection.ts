import {
  type CrawlPage,
  type RepositoryInspection,
  type RepositoryReview,
  type SetupRepository,
} from "@repo/contracts";
import { WorkspaceError } from "@repo/db";
import { repositoryCrawl } from "worker/website";
import { repositoryHome } from "./repository-folder";
import { identifyRepository } from "./repository-identity";
import { analyzeImplementation } from "./native";
import { extractRepository } from "./repository-archive";
import {
  githubApp,
  inspectionSource,
  repositoryArchive,
} from "./setup-github-client";
import { findSiteRepository, homepageAssets } from "./setup-github-recovery";

type App = NonNullable<ReturnType<typeof githubApp>>;
type Evidence = {
  site: string;
  brand: string;
  pages: Pick<
    CrawlPage,
    "url" | "headings" | "title" | "links" | "navigation" | "h1"
  >[];
  verified: boolean;
  exclusions: string[];
};

async function inspect(
  app: App,
  repo: SetupRepository,
  source: Evidence,
): Promise<RepositoryInspection> {
  const { archive, homepage, deployments, pagesUrl } = await inspectionSource(
    app,
    repo,
  );
  const [{ files, paths, excluded }, home] = await Promise.all([
    extractRepository(archive, null),
    repositoryHome({
      site: source.site,
      fullName: repo.fullName,
      exclusions: source.exclusions,
      homepage,
      pagesUrl,
    }).catch(() => null),
  ]);
  const site = home?.proposal ?? source.site;
  const live = home
    ? [home.page, ...source.pages.filter((p) => p.url !== home.page.url)]
    : source.pages;
  const pages = live.map((p) => ({
    url: p.url,
    title: p.title,
    headings: p.h1 ? [p.h1, ...p.headings] : p.headings,
    links: [...new Set([...p.links, ...p.navigation.map((n) => n.url)])],
  }));
  const identity = identifyRepository({
    site,
    brand: source.brand,
    files,
    paths,
    pages,
    deployments,
    homepage,
    assets: home ? homepageAssets(home) : [],
  });
  const routes = pages
    .flatMap((p) => [p.url, ...p.links])
    .flatMap((value) => {
      const url = URL.parse(value, site);
      if (
        !url ||
        url.hostname.replace(/^www\./, "") !==
          new URL(site).hostname.replace(/^www\./, "")
      )
        return [];
      return [url.pathname];
    });
  const implementation =
    identity.root === null
      ? null
      : analyzeImplementation({
          root: identity.root,
          paths,
          files,
          routes: [...new Set(routes)],
          pages: live,
        });
  return {
    sha: repo.sha,
    site: source.site,
    inspectedAt: new Date().toISOString(),
    files: paths.length,
    excluded,
    pages: pages.length,
    deployments: deployments.length,
    proposal: home?.proposal ?? null,
    identity,
    implementation,
    preview: !implementation
      ? null
      : !source.verified || home?.proposal
        ? {
            status: "unverified",
            reason: "Verify the website address before running a build.",
          }
        : { status: "pending", reason: "Preparing an isolated build." },
  };
}

export async function reviewRepository(
  app: App,
  repo: SetupRepository,
  source: Evidence,
  used: number[],
  previous: string | null,
) {
  let selected = repo;
  let inspection = await inspect(app, repo, source);
  let matches = 0;
  if (inspection.identity.verdict === "mismatch") {
    const recovery = await findSiteRepository(
      app,
      source.site,
      repo,
      used,
      source.exclusions,
    );
    matches = recovery.matches.length;
    if (recovery.replacement) {
      const alternative = await inspect(app, recovery.replacement, source);
      if (alternative.identity.verdict === "match" && !alternative.proposal) {
        selected = recovery.replacement;
        inspection = alternative;
      }
    }
  }
  const { identity } = inspection;
  const review: RepositoryReview = {
    verdict:
      identity.verdict === "ambiguous" || inspection.proposal
        ? "unknown"
        : identity.verdict,
    named: identity.assets.named,
    found: identity.assets.found,
    matches,
    previous: selected === repo ? previous : repo.fullName,
    inspection,
  };
  return { selected, review };
}

export function repositoryReader(env: Record<string, string | undefined>) {
  const app = githubApp(env);
  return async (
    repo: SetupRepository,
    root: string,
    url: string,
    exclusions: string[],
  ) => {
    if (!app) return null;
    try {
      const { files } = await extractRepository(
        await repositoryArchive(app, repo),
        null,
      );
      const prefix = root ? root + "/" : "";
      const entries = [...files]
        .filter(([path]) => path.startsWith(prefix))
        .map(([path, body]) => ({
          path: path.slice(prefix.length),
          size: Buffer.byteLength(body),
        }));
      return repositoryCrawl(url, exclusions, {
        files: entries,
        read: async (path) => files.get(prefix + path) ?? null,
      });
    } catch (error) {
      if (error instanceof WorkspaceError) return null;
      throw error;
    }
  };
}
