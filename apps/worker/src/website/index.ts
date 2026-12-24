import { crawl } from "./crawl";
import type {
  CrawlState,
  CrawlPage,
  PageAudit,
  PageAuditInput,
  ResearchTarget,
} from "@repo/contracts";
import { audit } from "./audit";
import { Resolver } from "node:dns/promises";
import { verify, type Challenge } from "./proof";
import { read } from "./reader";
import { research } from "./research";
import { SiteError, type Network } from "./network";

const network: Network = {
  dns: new Resolver({ timeout: 1500, tries: 2 }),
  send(destination, options) {
    const proxies = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"];
    if (
      proxies.some(
        (name) => process.env[name] || process.env[name.toLowerCase()],
      )
    )
      throw new SiteError("unreadable", "network_error");
    return fetch(destination, options);
  },
};

export const readWebsite = (url: string) => read(network, url);
export const readResearchPage = (
  target: ResearchTarget,
  exclusions: string[],
  site?: string,
) => research(network, target, exclusions, site);
export const checkProof = (challenge: Challenge) => verify(network, challenge);

export async function auditPage(input: PageAuditInput): Promise<PageAudit> {
  return audit(network, input);
}

export function crawlWebsite(
  state: CrawlState,
  checkpoint: (state: CrawlState) => Promise<void>,
  previous: readonly CrawlPage[],
  sections: string[],
) {
  return crawl(
    network,
    state,
    checkpoint,
    new Map(previous.map((page) => [page.url, page])),
    { sections },
  );
}
