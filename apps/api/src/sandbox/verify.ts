import { marked } from "marked";
import type { Observation } from "./browser-audit";
import type { PreviewCapture } from "./render";

export type ArticleExpectation = {
  route: string;
  listing: string;
  home: string;
  url: string;
  title: string;
  description: string;
  markdown: string;
  faq: { question: string; answer: string }[];
  images: number;
  forwarded?: string[];
  author?: { name: string; url?: string };
};

const plain = (value: unknown) =>
  typeof value === "string"
    ? value
        .normalize("NFKC")
        .toLowerCase()
        .replace(/(?<!\d)[.,]|[.,](?!\d)/gu, "")
        .replace(/[^\p{L}\p{N}\p{M}\p{Sc}%‰.,]/gu, "")
    : "";
const strip = (value: string) =>
  value
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/gu, "")
    .replace(/\[([^[\]\n]+)\]\([^)\n]+\)/gu, "$1")
    .replace(/\[S?\d+\]/gu, "");
const cleanPath = (value: string) => value.replace(/\/$/, "");
const matches = (a: unknown, b: unknown) => !!plain(a) && plain(a) === plain(b);
const canonical = (raw: unknown, url: string) => {
  if (typeof raw !== "string" || !raw) return false;
  const target = URL.parse(raw, url);
  return !!target && cleanPath(target.href) === cleanPath(url);
};

type RecordData = Record<string, unknown>;
const record = (item: unknown): item is RecordData =>
  typeof item === "object" && item !== null && !Array.isArray(item);
const array = (item: unknown) =>
  (Array.isArray(item) ? item : [item]).filter(record);
const hasType = (n: RecordData, re: RegExp) =>
  [n["@type"]].flat().some((t) => typeof t === "string" && re.test(t));

function structured(input: string[], article: ArticleExpectation) {
  const nodes: RecordData[] = [];
  for (const block of input) {
    try {
      for (const item of array(JSON.parse(block)))
        nodes.push(item, ...array(item["@graph"]));
    } catch {
      return "Correct invalid JSON inside application/ld+json.";
    }
  }
  const post = nodes.find(
    (n) =>
      hasType(n, /(Article|BlogPosting)$/i) &&
      matches(n.headline, article.title),
  );
  if (!post) return "Add Article JSON-LD with the approved headline.";
  const page = post.mainEntityOfPage;
  if (
    !canonical(
      record(page) ? (page["@id"] ?? page.url) : (page ?? post.url),
      article.url,
    )
  )
    return "Use the article canonical URL as mainEntityOfPage in the Article JSON-LD.";
  const people = (value: unknown) =>
    array(value).map((v) =>
      v.name || !v["@id"] ? v : (nodes.find((n) => n["@id"] === v["@id"]) ?? v),
    );
  const authors = people(post.author);
  if (
    !authors.some(
      (a) =>
        hasType(a, /(?:Person|Organization)$/i) &&
        (article.author
          ? matches(a.name, article.author.name)
          : !!plain(a.name)),
    ) ||
    !people(post.publisher).some((p) => !!plain(p.name))
  )
    return "Include the correct named author and publisher in the Article JSON-LD.";
  if (
    ![post.datePublished, post.dateModified].every(
      (v) => typeof v === "string" && Number.isFinite(Date.parse(v)),
    ) ||
    Date.parse(String(post.datePublished)) >
      Date.parse(String(post.dateModified))
  )
    return "Include valid publication and modification dates in the Article JSON-LD.";
  if (!matches(post.description, article.description))
    return "Keep the Article JSON-LD description consistent with the meta description.";
  const pairs = nodes
    .filter((n) => hasType(n, /FAQPage$/i))
    .flatMap((n) => array(n.mainEntity));
  if (
    article.faq.some(
      (q) =>
        !pairs.some(
          (p) =>
            hasType(p, /Question$/i) &&
            matches(p.name, strip(q.question)) &&
            array(p.acceptedAnswer).some(
              (a) => hasType(a, /Answer$/i) && matches(a.text, strip(q.answer)),
            ),
        ),
    )
  )
    return "Include each visible question and answer in FAQPage JSON-LD using plain text.";
  return null;
}

function missing(
  article: ArticleExpectation,
  post: NonNullable<Observation["post"]>,
) {
  const body = plain(post.text);
  const title = plain(article.title);
  const lines = strip(
    article.markdown
      .replace(/^ {0,3}(?:```|~~~)[^\n]*$/gm, "")
      .replace(/^[ \t]*\d{1,9}[.)][ \t]+/gm, ""),
  )
    .split("\n")
    .map(plain);
  const prose = (line: string) => !!line && line !== title;
  if (!lines.some(prose)) return "The approved draft has no article text.";
  const first = lines.findIndex((line) => prose(line) && !body.includes(line));
  if (first >= 0)
    return (
      "Render the approved article in full. The first missing or changed passage is Markdown line " +
      (first + 1) +
      "."
    );

  if (
    article.faq.some(
      (q) =>
        ![q.question, q.answer].every((part) =>
          body.includes(plain(strip(part))),
        ),
    )
  )
    return "Make all approved FAQ questions and answers accessible in the article.";
  return null;
}

function anchors(markdown: string) {
  const list = new Set<string>();
  marked.walkTokens(marked.lexer(markdown), (token) => {
    if (token.type === "link" && /^https?:|^\//i.test(token.href))
      list.add(token.href);
  });
  return [...list];
}

export function forwardedUrls({
  url,
  markdown,
  forwarded,
}: Pick<ArticleExpectation, "url" | "markdown" | "forwarded">) {
  if (!forwarded?.length) return [];
  const base = new URL(url);
  const own = base.hostname.replace(/^www\./, "");
  const destinations = new Set<string>();
  for (const href of anchors(markdown)) {
    const link = URL.parse(href, base);
    if (
      !link ||
      !/^https?:$/.test(link.protocol) ||
      link.username ||
      link.password ||
      link.port !== base.port ||
      link.hostname.replace(/^www\./, "") !== own
    )
      continue;
    if (
      !forwarded.some(
        (prefix) =>
          link.pathname === prefix || link.pathname.startsWith(prefix + "/"),
      )
    )
      continue;
    link.hash = "";
    destinations.add(link.href);
  }
  return [...destinations];
}

function missingLinks(text: string, base: string, urls: string[]) {
  const own = new URL(base).hostname.replace(/^www\./, "");
  const key = (text: string) => {
    const url = URL.parse(text, base);
    if (!url || !/^https?:$/.test(url.protocol)) return "";
    const local =
      url.origin === "http://127.0.0.1:3000" ||
      url.hostname.replace(/^www\./, "") === own;
    return (
      (local ? "" : url.origin) +
      cleanPath(url.pathname) +
      url.search +
      url.hash
    );
  };
  const actual = new Set(urls.map(key));
  return anchors(text).filter((url) => !actual.has(key(url))).length;
}

export function verify(
  shots: (PreviewCapture & { observation?: Observation })[],
  expected: ArticleExpectation,
) {
  for (const shot of shots) {
    const details = shot.observation;
    if (!details) continue;
    const { post, path, skin, overflow, linked } = details;
    const { route, listing, home } = expected;
    const issues: string[] = [],
      checks: string[] = [],
      warnings: string[] = [];
    shot.issues = issues;
    shot.checks = checks;
    shot.warnings = warnings;
    function test(name: string, condition: boolean, message: string) {
      if (condition) checks.push(name);
      else issues.push(message);
    }
    test(
      "Route",
      shot.status >= 200 &&
        shot.status < 300 &&
        cleanPath(path) === cleanPath(shot.path),
      "Serve the expected route without redirects or error pages (HTTP " +
        shot.status +
        ").",
    );
    test(
      "Responsive layout",
      !overflow,
      "Remove " +
        overflow +
        "px of horizontal overflow at " +
        shot.width +
        "px.",
    );
    if (shot.path === route || shot.path === listing || shot.path === home) {
      const target =
        shot.path === route
          ? listing + " or " + home
          : shot.path === listing
            ? route
            : listing + " or " + route;
      test(
        "Navigation",
        linked,
        "Provide a visible, working link to " +
          target +
          " at " +
          shot.width +
          "px.",
      );
    }
    const reference = shots.find(
      (s) => s.path === home && s.width === shot.width,
    )?.observation?.skin;
    if (reference && shot.path !== home) {
      const overlap = [skin.family, skin.heading, skin.paragraph].some((f) =>
        [reference.family, reference.heading, reference.paragraph].includes(f),
      );
      test(
        "Site typography",
        overlap,
        "Use the website’s existing typefaces and shared layout.",
      );
      if (
        skin.background !== reference.background &&
        skin.color !== reference.color
      )
        warnings.push(
          "Check the page colors against the site. Both text and background colors differ.",
        );
    }
    if (shot.path === listing)
      test(
        "Article listing",
        plain(details.listing).includes(plain(expected.title)),
        "Include the approved title in the visible article listing.",
      );
    if (!post) continue;
    if (skin.size < 14)
      warnings.push("Article body text is smaller than 14px.");
    test(
      "Heading",
      matches(details.heading, expected.title),
      "Use a single visible H1 matching the approved title.",
    );
    test(
      "Title",
      plain(details.title).includes(plain(expected.title)),
      "Set the page title to the approved title. A site suffix is allowed.",
    );
    test(
      "Description",
      matches(post.description, expected.description),
      "Use the approved article excerpt for the meta description.",
    );
    test(
      "Canonical",
      canonical(post.canonical, expected.url),
      "Set one canonical link to " + expected.url + ".",
    );
    if (post.robots && /noindex|none/i.test(post.robots))
      issues.push("Remove noindex from the production article.");
    if (
      (post.og && !plain(post.og).includes(plain(expected.title))) ||
      (post.ogUrl && !canonical(post.ogUrl, expected.url))
    )
      warnings.push(
        "Update the Open Graph title and URL to identify this article.",
      );
    const schema = structured(post.structured, expected);
    test("Structured data", schema === null, schema ?? "");
    const unrendered = missing(expected, post);
    test("Article content", unrendered === null, unrendered ?? "");
    const absent = missingLinks(expected.markdown, expected.url, post.urls);
    test(
      "Citations and links",
      !absent,
      "Restore " + absent + " missing approved links or citations.",
    );
    test(
      "Section links",
      !post.broken,
      "Point each section link at an existing heading ID, including links inside the collapsed table of contents.",
    );
    test(
      "Internal destinations",
      !post.failed.length,
      "Fix internal page destinations at link positions " +
        post.failed.map((i) => i + 1).join(", ") +
        ".",
    );
    if (post.forwarded)
      warnings.push(
        "Hosted links use external routing and are checked separately from the isolated site.",
      );
    if (post.total > post.tested)
      warnings.push(
        "Only the first " +
          post.tested +
          " internal page destinations were opened.",
      );
    test(
      "Media",
      !post.unloaded && post.images >= expected.images,
      "Restore approved images. Expected " +
        expected.images +
        ", found " +
        post.images +
        ", unloaded " +
        post.unloaded +
        ".",
    );
    if (post.alt)
      warnings.push("Include alternate text for each content image.");
  }
  for (const shot of shots) delete shot.observation;
}
