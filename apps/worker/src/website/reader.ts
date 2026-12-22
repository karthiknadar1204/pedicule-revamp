import { createHash } from "node:crypto";
import type { SiteRead } from "@repo/contracts";
import type { Network } from "./network";
import {
  candidate,
  clean,
  pageRequest,
  visible,
  inventory,
  type PageDocument,
} from "./document";

function extract({ $, page, body, headers }: PageDocument) {
  visible($);
  const meta = (selector: string) => $(selector).first().attr("content");
  const name = clean(
    meta('meta[property="og:site_name" i]') ||
      meta('meta[name="application-name" i]') ||
      $("title").first().text() ||
      $("h1").first().text(),
    160,
  );
  const description = clean(
    meta('meta[name="description" i]') ||
      meta('meta[property="og:description" i]'),
    1000,
  );
  const language = clean(
    $("html").attr("lang") || headers.get("content-language")?.split(",")[0],
    35,
  );
  const headings = $("h1,h2,h3")
    .slice(0, 12)
    .map((_, element) => clean($(element).text(), 240))
    .get();
  const canonicalUrl = candidate(
    $('link[rel~="canonical" i]').attr("href"),
    page,
  );
  $("head,nav,footer").remove();
  const excerpt = clean(
    $("h1,h2,h3,p,li")
      .slice(0, 100)
      .map((_, element) => $(element).text())
      .get()
      .join(" "),
    2000,
  );
  return {
    name,
    description,
    language,
    headings,
    canonicalUrl,
    excerpt,
    fingerprint: createHash("sha256").update(body).digest("hex"),
  };
}

export async function read(
  network: Network,
  originalUrl: string,
): Promise<SiteRead> {
  const { visit, trace, get, failure } = pageRequest(network);
  try {
    const document = await visit(originalUrl);
    const data = extract(document);
    const complete = !!(data.name && data.description);
    const { urls: candidates } = await inventory(
      get,
      document.page,
      document.rules,
    );
    return {
      ...data,
      originalUrl,
      finalUrl: trace.finalUrl,
      candidates,
      status: !complete
        ? "incomplete"
        : trace.redirects.length
          ? "redirected"
          : "ready",
      reason: complete ? null : "missing_metadata",
    };
  } catch (error) {
    return {
      originalUrl,
      finalUrl: trace.finalUrl,
      ...failure(error),
      name: null,
      description: null,
      language: null,
      canonicalUrl: null,
      headings: [],
      excerpt: null,
      fingerprint: null,
      candidates: [],
    };
  }
}
