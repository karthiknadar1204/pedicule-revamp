import { normalizeWebsite } from "@repo/contracts";
import { websiteHome } from "worker/website";

type Site = {
  site: string;
  fullName: string;
  homepage: string | null;
  pagesUrl: string | null;
  exclusions?: string[];
};

const hostname = (url: URL) => url.hostname.replace(/^www\./, "");

function folders(site: Site) {
  const root = new URL(site.site);
  const [owner, name] = site.fullName.split("/");
  const candidates = [site.pagesUrl, site.homepage];
  const host = hostname(root);
  if (
    host === owner?.toLowerCase() + ".github.io" &&
    name &&
    name.toLowerCase() !== host &&
    /^[\w.-]+$/.test(name)
  )
    candidates.push(new URL("/" + name + "/", root).href);
  const urls = new Set<string>();
  for (const candidate of candidates) {
    const address = candidate && normalizeWebsite(candidate);
    if (!address || hostname(address) !== host) continue;
    const folder = address.pathname
      .replace(/\/index\.html?$/i, "")
      .replace(/\/+$/, "");
    if (/^(\/[\w.~-]+){1,4}$/.test(folder))
      urls.add(new URL(folder + "/", root).href);
  }
  return urls;
}

export async function repositoryHome(
  input: Site,
  network?: Parameters<typeof websiteHome>[1],
) {
  try {
    return {
      ...(await websiteHome(input.site, network, input.exclusions)),
      proposal: null,
    };
  } catch (error) {
    if (
      new URL(input.site).pathname !== "/" ||
      !(error instanceof Error) ||
      !["http_404", "http_410"].includes(error.message)
    )
      throw error;
    for (const proposal of folders(input)) {
      const home = await websiteHome(proposal, network, input.exclusions).catch(
        () => null,
      );
      if (home?.html.trim()) return { ...home, proposal };
    }
    throw error;
  }
}
