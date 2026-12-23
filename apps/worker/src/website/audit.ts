import { createHash } from "node:crypto";
import {
  canonicalPage,
  pageAudit,
  type PageAudit,
  type PageAuditInput,
} from "@repo/contracts";
import { metadata, passage, reviewArticle, sameHost } from "./article";
import {
  clean,
  inventory,
  pageRequest,
  visible,
  type PageDocument,
} from "./document";
import { agent, SiteError, websiteUrl, type Network } from "./network";

type Check = PageAudit["checks"][number];
type Request = ReturnType<typeof pageRequest>;

function check(
  key: string,
  label: string,
  pass: boolean | null,
  evidence: string,
): Check {
  return {
    key,
    label,
    state: pass === null ? "unknown" : pass ? "pass" : "fail",
    evidence,
  };
}

function accessChecks(
  { httpStatus, allowed, redirects, finalUrl }: Request["trace"],
  reason: string | null,
) {
  const robots = reason === "robots_denied" ? false : allowed;
  const redirected = redirects.length > 0 || reason === "redirect_limit";
  return [
    check(
      "status",
      "Response status",
      httpStatus === null ? null : httpStatus === 200,
      httpStatus === null ? "No page response" : `HTTP ${httpStatus}`,
    ),
    check(
      "robots",
      "Robots access",
      robots,
      robots === null
        ? "No access decision"
        : robots
          ? "The crawler is allowed"
          : "Crawling or storing this page is restricted",
    ),
    check(
      "redirects",
      "Redirects",
      redirected ? false : httpStatus === null ? null : true,
      redirected
        ? `${redirects.length} redirect${redirects.length === 1 ? "" : "s"} · ${finalUrl}`
        : httpStatus === null
          ? "No page response"
          : "Direct response",
    ),
  ];
}

function blocked(input: PageAuditInput, request: Request, error: unknown) {
  const { reason, status } = request.failure(error);
  const { finalUrl, httpStatus, redirects } = request.trace;
  return pageAudit.parse({
    originalUrl: input.url,
    observedAt: new Date().toISOString(),
    status,
    reason,
    finalUrl,
    httpStatus,
    redirects,
    checks: accessChecks(request.trace, reason),
    score: null,
    articleStatus: "unknown",
    articleEvidence: "No permitted article extract. Brand coverage is unknown.",
    title: null,
    excerpt: null,
    language: null,
    canonicalUrl: null,
    fingerprint: null,
    headings: [],
    paidEvidence: null,
    internalLinks: [],
    sitemap: [],
    renderingRequired: null,
    boundary: "One selected page · No content retained · Inventory incomplete",
  });
}

function resolveLink(value: string | undefined, base: URL) {
  if (!value?.trim()) return null;
  try {
    return websiteUrl(value.trim(), base);
  } catch {
    return null;
  }
}

function inspectLinks({ $, page, rules, headers }: PageDocument) {
  const baseTag = $("base[href]").first().attr("href");
  const base = resolveLink(baseTag, page) ?? page;
  const tags = $('link[rel~="canonical" i]');
  const header = [
    ...(headers.get("link") ?? "").matchAll(
      /<([^>]+)>\s*;\s*rel\s*=\s*(?:"canonical"|canonical)(?=\s*[,;]|$)/gi,
    ),
  ];
  const count = tags.length + header.length;
  const canonicalUrl =
    (tags.length
      ? resolveLink(tags.first().attr("href"), base)
      : resolveLink(header[0]?.[1], page)
    )?.href ?? null;
  const target = canonicalPage(page.href);
  const canonical = check(
    "canonical",
    "Canonical URL",
    count === 1 && !!canonicalUrl && canonicalPage(canonicalUrl) === target,
    count > 1
      ? `${count} canonical declarations`
      : (canonicalUrl ?? "No valid canonical URL"),
  );
  const internal = new Set<string>();
  for (const el of $("a[href]").slice(0, 500)) {
    const link = resolveLink($(el).attr("href"), base);
    if (
      !link ||
      link.origin !== page.origin ||
      !rules.isAllowed(link.href, agent)
    )
      continue;
    const url = canonicalPage(link.href);
    if (
      url &&
      url !== target &&
      URL.parse(url)?.origin === page.origin &&
      rules.isAllowed(url, agent)
    )
      internal.add(url);
    if (internal.size === 50) break;
  }
  const internalLinks = [...internal];
  return { canonical, canonicalUrl, internalLinks };
}

function languageDefined(language: string | null) {
  try {
    return !!language && Intl.getCanonicalLocales(language).length === 1;
  } catch {
    return false;
  }
}

function membership(
  page: URL,
  map: Awaited<ReturnType<typeof inventory>> | null,
) {
  const key = canonicalPage(page.href);
  const included = map?.urls.some((url) => canonicalPage(url) === key);
  if (!map?.source)
    return check(
      "sitemap",
      "Sitemap membership",
      null,
      map
        ? "Sitemap unavailable or unsupported"
        : "Only owned sites are checked",
    );
  if (included)
    return check(
      "sitemap",
      "Sitemap membership",
      true,
      `Listed in ${map.source}`,
    );
  if (!map.complete)
    return check(
      "sitemap",
      "Sitemap membership",
      null,
      `Partial inventory from ${map.source}`,
    );
  return check(
    "sitemap",
    "Sitemap membership",
    false,
    `Not listed in ${map.source}`,
  );
}

async function inspect(
  input: PageAuditInput,
  request: Request,
  document: PageDocument,
) {
  const { page, $, body, rules } = document;
  const { title, language, schema, script, restricted } = metadata(document);
  visible($);
  const { canonical, canonicalUrl, internalLinks } = inspectLinks(document);
  const article = passage($);
  if (article.restricted) throw new SiteError("blocked", "restricted_content");
  const { text, headings, h1, direct, paidEvidence, hasCopy, textLimit } =
    article;
  const minimal = text.length < 80 || !hasCopy;
  const renderingRequired = script && minimal;
  const reason = renderingRequired
    ? "rendering_required"
    : minimal
      ? "limited_content"
      : textLimit
        ? "text_limit"
        : restricted
          ? "partial_content"
          : null;
  const content = clean(text, 2000);
  const review = reviewArticle(input, page, article, reason === null);
  const map =
    input.owned && sameHost(input.url, page)
      ? await inventory(request.get, page, rules)
      : null;
  const checks = [
    ...accessChecks(request.trace, null),
    canonical,
    membership(page, map),
    check("title", "Page title", !!title, title ?? "No HTML title"),
    check(
      "headings",
      "Main heading",
      h1.length === 1,
      h1.length === 1
        ? `One H1 · ${h1[0]}`
        : `${h1.length} nonempty H1 headings`,
    ),
    check(
      "internal",
      "Internal links",
      internalLinks.length > 0,
      internalLinks.length
        ? `${internalLinks.length} distinct crawlable links found`
        : "No crawlable links to other pages on this origin",
    ),
    check(
      "answer",
      "Direct answer",
      !!direct,
      direct ??
        "No 40–600 character paragraph after a question heading or marked as a short answer",
    ),
    check(
      "schema",
      "Structured data",
      !!schema,
      schema ?? "No recognized Schema.org markup",
    ),
    check(
      "language",
      "Language",
      languageDefined(language),
      language ?? "No declared language",
    ),
    check(
      "html",
      "HTML content",
      !minimal,
      `${textLimit ? "Over 60,000" : text.length} visible characters · ${hasCopy ? "Paragraph found" : "No substantial paragraph"}`,
    ),
    check(
      "rendering",
      "Available without scripts",
      renderingRequired ? false : minimal ? null : true,
      renderingRequired
        ? "Scripts present with little readable HTML. Rendered inspection requires a separate quote."
        : minimal
          ? "Limited HTML, no script dependency detected"
          : "Readable HTML without executing scripts",
    ),
  ];
  const tested = checks.filter((c) => c.state !== "unknown");
  const score = Math.round(
    (100 * tested.filter((c) => c.state === "pass").length) / tested.length,
  );
  const { httpStatus, redirects, finalUrl } = request.trace;
  const boundary = [
    "One HTML page · 1 MiB limit",
    "Up to 50 internal links",
    map ? "First sitemap · Up to 50 URLs" : "No sitemap requested",
    "Site inventory incomplete",
  ];
  return pageAudit.parse({
    status: reason ? "incomplete" : "ready",
    reason,
    originalUrl: input.url,
    finalUrl,
    observedAt: new Date().toISOString(),
    httpStatus,
    title,
    excerpt: content,
    language,
    headings,
    canonicalUrl,
    paidEvidence,
    redirects,
    checks,
    score,
    internalLinks,
    sitemap: map?.urls ?? [],
    boundary: boundary.join(" · "),
    renderingRequired,
    fingerprint: createHash("sha256").update(body).digest("hex"),
    textFingerprint: createHash("sha256")
      .update(JSON.stringify([title, text]))
      .digest("hex"),
    ...review,
  });
}

export async function audit(
  network: Network,
  input: PageAuditInput,
): Promise<PageAudit> {
  const request = pageRequest(network);
  try {
    const document = await request.visit(input.url);
    return await inspect(input, request, document);
  } catch (error) {
    return blocked(input, request, error);
  }
}
