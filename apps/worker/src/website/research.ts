import {
  insideWebsite,
  type ResearchPage,
  type ResearchTarget,
} from "@repo/contracts";
import { passage, sameHost } from "./article";
import { excludedPaths, publicPath } from "./crawl";
import { pageRequest, type PageDocument } from "./document";
import { SiteError, type Network } from "./network";
import { safe, visibleCopy } from "./understand";

const reasons: Record<string, string> = {
  access_denied: "The site refused access to this page.",
  crawl_delay: "The site requires a delay between requests.",
  excluded: "This page is outside the permitted public paths.",
  external_redirect: "The page redirects to another site.",
  invalid_url: "The address or redirect is invalid.",
  network_error: "The site could not be reached.",
  private_destination: "This address is outside the public network.",
  redirect_limit: "Too many redirects.",
  restricted: "The page requires a sign-in or browser check.",
  robots_denied: "The site restricts reading or saving this page.",
  timeout: "The site took too long to respond.",
  too_large: "This page exceeds the download limit.",
  too_short: "Too little readable text for reliable quotations.",
  unsupported_type: "The site returned an unsupported file type.",
};

export function retryableRead(error: string) {
  return (
    error === reasons.timeout ||
    error === reasons.network_error ||
    /^The site returned HTTP (?:408|5\d\d)\.$/.test(error)
  );
}

function extract({ $, page }: PageDocument) {
  visibleCopy($);
  const title = safe($("title").first().text(), 240) ?? page.hostname;
  $("button,[role=button],dialog").remove();
  const { blocks, headings, restricted } = passage($);
  if (restricted) throw new SiteError("blocked", "restricted");
  const limit = 16_000;
  const lines = [];
  let count = 0;
  let truncated = false;
  for (const block of blocks.split("\n")) {
    const line = safe(block, limit + 1);
    if (!line) continue;
    if (count + line.length > limit) {
      truncated = true;
      break;
    }
    lines.push(line);
    count += line.length + 1;
  }
  const text = lines.join("\n");
  if (text.length < 300) throw new SiteError("unreadable", "too_short");
  const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
  let words = 0;
  for (const part of segmenter.segment(blocks)) if (part.isWordLike) words++;
  return {
    title,
    text,
    headings: headings.flatMap((heading) => safe(heading, 180) ?? []),
    words,
    truncated,
    finalUrl: page.href,
    error: null,
  };
}

export async function research(
  network: Network,
  target: ResearchTarget,
  exclusions: string[],
  site?: string,
): Promise<ResearchPage> {
  const request = pageRequest(network, {
    timeoutMs: 8000,
    policies: new Map(),
    prepare(url, kind) {
      if (!sameHost(target.url, url))
        throw new SiteError("blocked", "external_redirect");
      if (site && kind === "page" && !insideWebsite(site, url.href))
        throw new SiteError("blocked", "excluded");
      const path = publicPath(url, kind);
      if (
        excludedPaths(url, exclusions).some(
          (p) => path === p || path.startsWith(p + "/"),
        )
      )
        throw new SiteError("blocked", "excluded");
      return url;
    },
  });
  try {
    const result = extract(await request.visit(target.url));
    return { ...target, ...result, retrievedAt: new Date().toISOString() };
  } catch (error) {
    const { reason } = request.failure(error);
    return {
      ...target,
      text: "",
      finalUrl: request.trace.finalUrl,
      retrievedAt: new Date().toISOString(),
      error: /^http_\d{3}$/.test(reason)
        ? "The site returned HTTP " + reason.slice(5) + "."
        : (reasons[reason] ?? "This page could not be read."),
    };
  }
}
