import { normalizeWebsite, type Qualification } from "@repo/contracts";
import {
  clean,
  pageRequest,
  redirectCodes,
  type PageDocument,
} from "./document";
import { MissingAddress, network, type Client, type Network } from "./network";
import { hosting, platform } from "./platform";
import { siteScope } from "./scope";
import { ageEvidence } from "./website-age";

function market({ $, page, headers }: PageDocument) {
  const raw =
    $("html").attr("lang") ||
    $('meta[property="og:locale" i]').attr("content") ||
    headers.get("content-language")?.split(",")[0];
  let locale: Intl.Locale | null = null;
  try {
    if (raw) locale = new Intl.Locale(raw.trim().replaceAll("_", "-"));
  } catch {
    locale = null;
  }
  const declared = $('meta[name="geo.region" i]')
    .attr("content")
    ?.split("-")[0];
  const tld = page.hostname.split(".").at(-1);
  const region = declared || locale?.region || tld;
  const country = region?.toUpperCase();
  return {
    country:
      country && /^[A-Z]{2}$/.test(country)
        ? country === "UK"
          ? "GB"
          : country
        : null,
    language:
      locale && /^[a-z]{2,3}$/.test(locale.language) ? locale.language : null,
  };
}

async function blog(
  doc: PageDocument,
  get: Client,
  scope: ReturnType<typeof siteScope>,
) {
  const { page, $ } = doc;
  const base = new URL(page.href);
  base.pathname = scope.root.pathname.replace(/\/$/, "") + "/";
  const target = scope.resolve("blog", base, "page");
  if (!target) return false;
  for (const node of $("a[href]").toArray()) {
    if (scope.resolve($(node).attr("href"), page, "page") === target)
      return true;
  }
  try {
    const response = await get(new URL(target), "page");
    if (response.status === 200)
      return !!response.body && response.body !== doc.body;
    return (
      redirectCodes.includes(response.status) &&
      scope.resolve(
        response.headers.get("location") ?? undefined,
        new URL(target),
        "page",
      ) === target
    );
  } catch {
    return false;
  }
}

function negative(
  url: string,
  verdict: Qualification["verdict"],
  signal: string,
): Qualification {
  return {
    url,
    verdict,
    checkedAt: new Date().toISOString(),
    destination: null,
    platform: "unreachable",
    framework: null,
    host: null,
    signals: [signal],
    confidence: verdict === "unknown" ? "low" : "high",
    hasBlog: false,
    company: null,
    country: null,
    language: null,
    confirmed: false,
    canContinue: false,
  };
}

async function probe(net: Network, site: URL) {
  const url = site.href;
  const scope = siteScope(url, [], null);
  const request = pageRequest(net, { ...scope, sampleBytes: 400_000 });
  try {
    const doc = await request.visit(url);
    scope.lock(doc.page);
    const host = hosting(doc.page, doc.headers);
    const { $ } = doc;
    const company = clean(
      $('meta[property="og:site_name" i],meta[name="application-name" i]')
        .first()
        .attr("content") ||
        $("title").first().text() ||
        $("h1").first().text(),
      160,
    );
    return {
      url,
      checkedAt: new Date().toISOString(),
      destination: null,
      host,
      company,
      confirmed: false,
      hasBlog: await blog(doc, request.get, scope),
      ...market(doc),
      ...platform(doc, host),
    } satisfies Qualification;
  } catch (error) {
    const reason = request.failure(error).reason;
    if (reason === "external_redirect") {
      const to = request.trace.redirects.at(-1)?.to;
      const destination = to && normalizeWebsite(to)?.href;
      if (destination)
        return {
          ...negative(url, "moved", "The website redirects to another host"),
          destination,
        };
    }
    if (error instanceof MissingAddress)
      return negative(url, "missing", "The domain does not exist");
    if (
      [
        "private_destination",
        "invalid_url",
        "private_query",
        "excluded",
      ].includes(reason)
    )
      return negative(url, "blocked", "A public website address is required");
    if (request.trace.httpStatus === 404 || request.trace.httpStatus === 410) {
      if (site.hostname.endsWith(".github.io") && site.pathname === "/")
        return {
          ...negative(
            url,
            "folder",
            "Include the repository folder in the address",
          ),
          host: "GitHub Pages",
        };
      return negative(url, "missing", "No page exists at this address");
    }
    return negative(
      url,
      "unknown",
      "Website check inconclusive (" + reason + ")",
    );
  }
}

export async function qualifyWebsite(
  input: string,
  net: Network = network,
): Promise<Qualification> {
  const site = normalizeWebsite(input);
  if (!site) throw new TypeError("Invalid website");
  try {
    const result = await probe(net, site);
    if (
      result.verdict === "missing" &&
      !site.hostname.startsWith("www.") &&
      !site.hostname.endsWith(".github.io")
    ) {
      const alternate = new URL(site.href);
      alternate.hostname = "www." + site.hostname;
      const retry = await probe(net, alternate);
      if (retry.platform !== "unreachable") return retry;
    }
    return result;
  } catch {
    return negative(
      site.href,
      "blocked",
      "A public website address is required",
    );
  }
}

export const websiteAge = (url: string) => ageEvidence(network, url);
