import { createHash } from "node:crypto";
import {
  setupProperty,
  sitemapHealth,
  type SitemapHealth,
} from "@repo/contracts";
import { WorkspaceError, type googleService } from "@repo/db";
import {
  checkSetupScopes,
  listSitemaps,
  siteSitemap,
  sitemapReading,
  submitSitemap,
} from "@repo/google";
import type { Reporting } from "./google-routes";
import { googleAccess, publicText } from "./setup-google";

async function sitemapUrl(address: string) {
  const url = new URL(address);
  const robots =
    url.pathname === "/"
      ? await publicText(new URL("/robots.txt", url), 50000).catch(() => "")
      : "";
  return siteSitemap(address, robots);
}

export async function sitemapForProject(
  store: ReturnType<typeof googleService>,
  config: Reporting,
  site: { url: string; monitoringAllowed: boolean } | null,
  setupEnabled: boolean,
  submission: { linkId: string; sitemap: string } | null,
): Promise<SitemapHealth> {
  const { links, grants } = await store.status();
  const link = links.find((l) => l.property.service === "search");
  if (
    !site ||
    !link ||
    !setupProperty(site.url, link.property) ||
    (submission && submission.linkId !== link.id)
  )
    throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
  const grant = grants.find(
    (g) =>
      g.id === link.grantId && !g.reconnect && g.services.includes("search"),
  );
  if (!grant) throw new WorkspaceError(409, "GOOGLE_RECONNECT");
  const canSubmit =
    setupEnabled &&
    site.monitoringAllowed &&
    !!grant.setupAccess &&
    (await store.isOwner());
  if (submission && !canSubmit)
    throw new WorkspaceError(403, "GOOGLE_FORBIDDEN");
  const key =
    "google:sitemap:" +
    createHash("sha256")
      .update(JSON.stringify([link.id, grant.id, link.property.id, site.url]))
      .digest("hex");
  const cache = process.env.REDIS_URL
    ? new Bun.RedisClient(process.env.REDIS_URL, {
        maxRetries: 1,
        connectionTimeout: 1500,
      })
    : null;
  try {
    if (cache) {
      const stored = await cache
        .get(key)
        .then((value) => value && sitemapHealth.parse(JSON.parse(value)))
        .catch(() => null);
      if (
        stored &&
        (!submission ||
          (stored.pending && stored.sitemap === submission.sitemap))
      )
        return { ...stored, canSubmit };
    }
    const sitemap = await sitemapUrl(site.url);
    const result = await googleAccess(
      store,
      config,
      grant.id,
      "search",
      false,
      async (token) => {
        const listed = await listSitemaps(token, link.property.id);
        const reading = sitemapReading(site.url, sitemap, listed, new Date());
        if (submission) {
          if (submission.sitemap === sitemap && reading.pending)
            return { ...reading, canSubmit };
          if (submission.sitemap !== sitemap || !reading.stale)
            throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
          await checkSetupScopes(token);
          const current = await store.status();
          if (
            !current.links.some(
              (l) => l.id === link.id && l.property.id === link.property.id,
            ) ||
            !current.grants.some(
              (g) => g.id === grant.id && g.setupAccess && !g.reconnect,
            )
          )
            throw new WorkspaceError(409, "GOOGLE_LINKS_CHANGED");
          await submitSitemap(token, link.property.id, sitemap);
          return {
            ...reading,
            canSubmit,
            submittedAt: new Date().toISOString(),
            pending: true,
          };
        }
        return { ...reading, canSubmit };
      },
    );
    if (cache)
      await cache
        .send("SET", [
          key,
          JSON.stringify(result),
          "EX",
          result.pending || result.errors > 0 ? "60" : "43200",
        ])
        .catch(() => undefined);
    return result;
  } finally {
    cache?.close();
  }
}
