import {
  searchconsole,
  type searchconsole_v1,
} from "@googleapis/searchconsole";
import { hasSearchSetupAccess } from "@repo/contracts";
import { authorized, GoogleError, request } from "./request";

const verificationBase = "https://www.googleapis.com/siteVerification/v1/";

export function verificationBody(file: string) {
  if (!/^google[A-Za-z0-9_-]{1,128}\.html$/.test(file))
    throw new GoogleError("invalid");
  return "google-site-verification: " + file;
}

export async function checkSetupScopes(token: string) {
  const { scopes } = await request(() =>
    authorized(token).auth.getTokenInfo(token),
  );
  if (!hasSearchSetupAccess(scopes)) throw new GoogleError("forbidden");
}

export async function verificationFile(token: string, identifier: string) {
  const { data } = await request(() =>
    authorized(token).auth.request<{ token?: string }>({
      method: "POST",
      url: verificationBase + "token",
      data: { site: { type: "SITE", identifier }, verificationMethod: "FILE" },
    }),
  );
  if (!data.token) throw new GoogleError("invalid");
  verificationBody(data.token);
  return data.token;
}

function consoleClient(token: string) {
  return searchconsole({ version: "v1", ...authorized(token) });
}

export async function confirmVerification(token: string, siteUrl: string) {
  await request(() =>
    authorized(token).auth.request({
      method: "POST",
      url: verificationBase + "webResource?verificationMethod=FILE",
      data: { site: { type: "SITE", identifier: siteUrl } },
    }),
  );
  try {
    await request(() => consoleClient(token).sites.add({ siteUrl }));
  } catch (error) {
    if (!(error instanceof GoogleError && error.kind === "forbidden"))
      throw error;
  }
}

export function siteSitemap(address: string, robots: string) {
  const site = new URL(address);
  const folder = site.pathname.replace(/\/+$/, "");
  if (folder) return site.origin + folder + "/sitemap.xml";
  const host = site.hostname.replace(/^www\./, "");
  for (const [, line] of robots.matchAll(/^\s*sitemap:\s*(\S+)\s*$/gim)) {
    const url = URL.parse(line!);
    if (
      url &&
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      (url.hostname === host || url.hostname.endsWith("." + host))
    )
      return url.href;
  }
  return "https://" + host + "/sitemap.xml";
}

export function sitemapReading(
  address: string,
  sitemap: string,
  listed: searchconsole_v1.Schema$WmxSitemap[],
  checked: Date,
) {
  const normalized = (path: string) =>
    path
      .replace(/^https?:\/\/(www\.)?/i, "")
      .replace(/\/+$/, "")
      .toLowerCase();
  const site = new URL(address);
  const host = site.hostname.replace(/^www\./, "");
  const folder = site.pathname.replace(/\/+$/, "");
  const scoped = listed.filter(({ path }) => {
    const url = path && URL.parse(path);
    if (!url) return false;
    if (folder)
      return (
        url.origin === site.origin && url.pathname.startsWith(folder + "/")
      );
    return url.hostname === host || url.hostname.endsWith("." + host);
  });
  const match =
    scoped.find(({ path }) => path === sitemap) ??
    scoped.find(({ path }) => path && normalized(path) === normalized(sitemap));
  const reads = (match ? [match] : scoped)
    .map(({ lastDownloaded }) => Date.parse(lastDownloaded ?? ""))
    .filter(Number.isFinite);
  const last = reads.length ? Math.max(...reads) : null;
  const submitted = Date.parse(match?.lastSubmitted ?? "");
  const age = checked.getTime() - submitted;
  const errors = Number(match?.errors ?? 0);
  return {
    sitemap,
    submittedAt: Number.isFinite(submitted)
      ? new Date(submitted).toISOString()
      : null,
    pending:
      age >= 0 &&
      age < 12 * 3600000 &&
      (match?.isPending === true ||
        (errors === 0 && (last === null || submitted > last))),
    errors,
    warnings: Number(match?.warnings ?? 0),
    lastReadAt: last === null ? null : new Date(last).toISOString(),
    stale: last === null || checked.getTime() - last >= 14 * 86400000,
    checkedAt: checked.toISOString(),
  };
}

export async function listSitemaps(token: string, siteUrl: string) {
  const { data } = await request(() =>
    consoleClient(token).sitemaps.list({ siteUrl }),
  );
  return data.sitemap ?? [];
}

export async function submitSitemap(
  token: string,
  siteUrl: string,
  feedpath: string,
) {
  await request(() =>
    consoleClient(token).sitemaps.submit({ siteUrl, feedpath }),
  );
}
