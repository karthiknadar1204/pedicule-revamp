import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { websiteHome } from "worker/website";
import {
  resourceId,
  type PreviewComparison,
  type RepositoryInspection,
  type RepositoryPreview,
  type SetupRepository,
} from "@repo/contracts";
import { extractRepository } from "./repository-archive";
import { repositoryArchive } from "./setup-github-client";
import { captureReference } from "./site-preview";
import { PreviewError, type PreviewCapture } from "./sandbox";
import { buildPreview, discardPreview } from "./sandbox/provider";

type Env = Record<string, string | undefined>;
const viewports = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
const ttl = 86400;
const directoryFor = (id: string) =>
  join(tmpdir(), "pedicule-inspect-" + resourceId.parse(id));
export async function cleanPreview(id: string, env: Env) {
  await rm(directoryFor(id), { force: true, recursive: true });
  await discardPreview(id, env);
}

function comparison(
  build: PreviewCapture,
  live: Awaited<ReturnType<typeof captureReference>>,
): PreviewComparison {
  const { path, width, height, mode, title, heading, overflow } = build;
  const result = { path, width, height, mode, title, heading, overflow };
  if (!live) return { ...result, live: null };
  const a = PNG.sync.read(build.image),
    b = PNG.sync.read(live.image);
  if ([a, b].some((p) => p.width !== width || p.height !== height))
    throw new PreviewError("CAPTURE_FAILED");
  return {
    ...result,
    live: {
      title: live.title,
      heading: live.heading,
      overflow: live.overflow,
      pixelsChanged: pixelmatch(a.data, b.data, undefined, width, height, {
        threshold: 0.1,
      }),
      canonicalMatches: !!live.canonical && live.canonical === build.canonical,
      missingLinks: live.links.filter((p) => !build.links.includes(p)).length,
    },
  };
}
export const previewKey = (id: string, index: number, side: string) =>
  "pedicule:preview:" + id + ":" + index + ":" + side;
async function compare(
  redis: string,
  site: string,
  exclusions: string[],
  id: string,
  shots: PreviewCapture[],
): Promise<RepositoryPreview> {
  const cache = new Bun.RedisClient(redis, {
    maxRetries: 1,
    connectionTimeout: 2000,
  });
  const captures: PreviewComparison[] = [];
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  try {
    for (const [i, shot] of shots.entries()) {
      const { width, height, path } = shot;
      const capture = () =>
        captureReference(site, path, exclusions, { width, height });
      const live = (await capture()) ?? (await capture());
      const save = (side: string, bytes: Buffer) =>
        cache.send("SET", [
          previewKey(id, i, side),
          bytes.toString("base64"),
          "EX",
          String(ttl),
        ]);
      await save("build", shot.image);
      if (live) await save("live", live.image);
      captures.push(comparison(shot, live));
    }
    return { status: "complete", id, expiresAt, captures };
  } finally {
    cache.close();
  }
}
export async function publicSettings(
  site: string,
  files: Map<string, string>,
  exclusions: string[],
) {
  const home = await websiteHome(site, undefined, exclusions).catch(() => null);
  const origin = new URL(home?.url ?? site).origin;
  const published = home?.html.match(
    /pk_(?:live|test)_[A-Za-z0-9_-]{15,128}/,
  )?.[0];
  const config: Record<string, string> = {};
  for (const body of files.values()) {
    for (const [key] of body.matchAll(
      /\b(?:NEXT_PUBLIC_|VITE_|PUBLIC_|NUXT_PUBLIC_)(?:APP_URL|SITE_URL|CLERK_PUBLISHABLE_KEY)\b/g,
    )) {
      if (!key.endsWith("CLERK_PUBLISHABLE_KEY")) config[key] = origin;
      else if (published) config[key] = published;
    }
  }
  return config;
}
export async function previewRepository(
  app: Parameters<typeof repositoryArchive>[0],
  repo: SetupRepository,
  inspection: RepositoryInspection,
  id: string,
  exclusions: string[],
  env: Env,
): Promise<RepositoryPreview> {
  const { site, implementation, identity } = inspection;
  if (
    !env.REDIS_URL ||
    !implementation ||
    identity.verdict !== "match" ||
    inspection.proposal ||
    repo.sha !== inspection.sha
  )
    return {
      status: "unavailable",
      reason: "Confirm the website and repository before building.",
    };
  const directory = directoryFor(id);
  await rm(directory, { force: true, recursive: true });
  await mkdir(directory, { mode: 0o700 });
  try {
    const { files } = await extractRepository(
      await repositoryArchive(app, repo),
      directory,
    );
    const example =
      implementation.articleRoutes[0] ?? implementation.exampleRoutes[0];
    const routes = example && example !== "/" ? [example, "/"] : ["/"];
    const shots = await buildPreview(
      {
        id,
        directory,
        routes,
        root: implementation.root,
        viewports,
        publicConfig: await publicSettings(site, files, exclusions),
      },
      env,
    );
    if (shots.some((s) => s.status < 200 || s.status >= 300))
      return {
        status: "failed",
        reason: "A selected page returned an unsuccessful HTTP status.",
      };
    return await compare(env.REDIS_URL, site, exclusions, id, shots);
  } catch (error) {
    if (!(error instanceof PreviewError) || error.code === "CLEANUP_FAILED")
      throw error;
    if (error.code === "SANDBOX_UNAVAILABLE")
      return {
        status: "unavailable",
        reason: "The isolated build service is unavailable.",
      };
    if (error.code.startsWith("UNSUPPORTED"))
      return {
        status: "unavailable",
        reason: "The site has no supported build or preview command.",
      };
    return {
      status: "failed",
      reason:
        error.code === "SANDBOX_TIMEOUT"
          ? "The isolated build timed out."
          : "The isolated build or page capture failed.",
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
