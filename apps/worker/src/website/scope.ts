import { normalizeWebsite } from "@repo/contracts";
import { pageRequest, rulesFor, type Rules } from "./document";
import { agent, network, SiteError, websiteUrl, type Network } from "./network";

type Policy = NonNullable<Parameters<typeof pageRequest>[1]>;
type Kind = Parameters<Policy["prepare"]>[1] | "asset";
const ignored = /^(utm_.*|fbclid|gclid|msclkid|mc_[ce]id)$/i;
const sensitive =
  /token|secret|session|passw|signature|api[-_]?key|auth|^key$|^code$|email|magic[-_]?link|^sig$/i;
const privatePath =
  /\/(api|admin|wp-admin|wp-login\.php|wp-json|auth|log-?out|sign-?out|checkout|cart|feed|tag|author)(\/|$)|\/page\/\d+$/i;
const asset =
  /\.(pdf|jpe?g|png|avif|gif|webp|svg|ico|bmp|zip|rar|7z|gz|tar|mp[34]|mov|avi|webm|wav|ogg|css|m?js|json|xml|txt|csv|docx?|xlsx?|pptx?|woff2?|ttf|otf|eot)$/i;

function pathOf(url: URL) {
  if (/%(?:2f|25|5c|3f|23|00)/i.test(url.pathname))
    throw new SiteError("blocked", "invalid_url");
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    throw new SiteError("blocked", "invalid_url");
  }
  return decoded
    .normalize("NFC")
    .replace(/\/{2,}/g, "/")
    .replace(/\/$/, "");
}

function inside(path: string, root: string) {
  return path === root || path.startsWith(root + "/");
}

export function identity(input: URL) {
  const url = normalizeWebsite(input.href);
  if (!url) throw new SiteError("blocked", "invalid_url");
  for (const [name, value] of input.searchParams) {
    if (ignored.test(name)) continue;
    if (sensitive.test(name) || /[\p{Cc}@]/u.test(value))
      throw new SiteError("blocked", "private_query");
    url.searchParams.append(name, value);
  }
  if (url.href.length > 2048) throw new SiteError("blocked", "invalid_url");
  url.pathname = url.pathname.replace(/\/$/, "");
  return url;
}

export function siteScope(
  site: string,
  exclusions: string[],
  served: string | null,
): SiteScope {
  const root = identity(websiteUrl(site));
  const folder = pathOf(root);
  const host = root.hostname.replace(/^www\./, "");
  function permitted(url: URL) {
    return (
      url.origin === root.origin ||
      (url.protocol === "https:" &&
        (url.hostname === host || url.hostname === "www." + host))
    );
  }
  const blocked = exclusions.flatMap((raw) => {
    const url = websiteUrl(raw.replace(/\*$/, ""), root);
    return permitted(url) ? [pathOf(url).toLowerCase()] : [];
  });
  let origin = served ? websiteUrl(served).origin : null;
  const policies: Policy["policies"] = new Map();
  function prepare(input: URL, kind: Kind) {
    const url = identity(input);
    if (!permitted(url) || (origin && url.origin !== origin))
      throw new SiteError("blocked", "external_redirect");
    if (kind === "robots" && url.pathname === "/robots.txt") return url;
    const path = pathOf(url);
    if (
      !inside(path, folder) ||
      privatePath.test(path) ||
      blocked.some((prefix) => inside(path.toLowerCase(), prefix))
    )
      throw new SiteError("blocked", "excluded");
    if (kind === "page" && (asset.test(path) || /\/_next(\/|$)/i.test(path)))
      throw new SiteError("blocked", "unsupported_type");
    if (
      (kind === "asset" || kind === "sitemap") &&
      !policies.get(url.origin)?.isAllowed(url.href, agent)
    )
      throw new SiteError("blocked", "robots_denied");
    return url;
  }
  function resolve(raw: string | undefined, base: URL, kind: Kind) {
    if (!raw?.trim() || raw.trim().startsWith("#")) return null;
    try {
      const url = prepare(websiteUrl(raw, base), kind);
      return policies.get(url.origin)?.isAllowed(url.href, agent)
        ? url.href
        : null;
    } catch {
      return null;
    }
  }
  const policy = { prepare, policies, timeoutMs: 8000 };
  async function refresh(net: Network, page: URL): Promise<Rules> {
    const { get } = pageRequest(net, policy);
    const rules = await rulesFor(get, page);
    if (rules.getCrawlDelay(agent))
      throw new SiteError("blocked", "crawl_delay");
    policies.set(page.origin, rules);
    return rules;
  }
  function lock(url: URL) {
    origin = prepare(url, "page").origin;
  }
  return { ...policy, root, resolve, lock, refresh };
}

export async function renderDocument(
  site: string,
  url: string,
  exclusions: string[],
  net: Network = network,
) {
  const scope = siteScope(site, exclusions, null);
  const { body, page } = await pageRequest(net, scope).visit(url);
  scope.lock(page);
  return {
    body,
    page,
    allowed: (target: URL) =>
      scope.resolve(target.href, page, "asset") === target.href,
  };
}

export type SiteScope = Policy & {
  root: URL;
  resolve(raw: string | undefined, base: URL, kind: Kind): string | null;
  lock(url: URL): void;
  refresh(net: Network, page: URL): Promise<Rules>;
};
