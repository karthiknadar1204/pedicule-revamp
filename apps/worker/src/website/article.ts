import {
  extractMentions,
  sourceDomain,
  type PageAudit,
  type PageAuditInput,
} from "@repo/contracts";
import { clean, type PageDocument } from "./document";

type Review = Pick<PageAudit, "articleStatus" | "articleEvidence">;

export function sameHost(url: string, page: URL) {
  return sourceDomain(new URL(url).hostname) === sourceDomain(page.hostname);
}

function structuredData($: PageDocument["$"]) {
  const annotations = $(
    '[itemscope][itemtype*="schema.org/"],[vocab*="schema.org"][typeof]',
  );
  if (annotations.length) return "Schema.org markup in HTML";
  for (const el of $('script[type="application/ld+json" i]').slice(0, 20)) {
    try {
      const value: unknown = JSON.parse($(el).text());
      const entries = Array.isArray(value) ? value : [value];
      if (
        entries.some(
          (v: unknown) =>
            v &&
            typeof v === "object" &&
            "@context" in v &&
            /^https?:\/\/schema\.org\/?$/i.test(String(v["@context"])) &&
            (("@type" in v && !!v["@type"]) ||
              ("@graph" in v &&
                Array.isArray(v["@graph"]) &&
                v["@graph"].length > 0)),
        )
      )
        return "Schema.org JSON-LD";
    } catch {
      continue;
    }
  }
  return null;
}

export function metadata({ $, headers }: PageDocument) {
  const title = clean($("title").first().text(), 240);
  const language = clean(
    $("html").attr("lang") || headers.get("content-language")?.split(",")[0],
    35,
  );
  const schema = structuredData($);
  const script = $("script[src],script[type='module']").length > 0;
  const restricted =
    $("[data-nosnippet],article iframe,main iframe").length > 0;
  return { title, language, schema, script, restricted };
}

export function passage($: PageDocument["$"]) {
  $(
    "head,nav,footer,aside,[role=navigation],[role=banner],[role=contentinfo]",
  ).remove();
  const articles = $("article");
  const focus =
    articles.length === 1 ? articles : $("main,[role=main]").first();
  const content = focus.length
    ? focus
    : $("body").length
      ? $("body").first()
      : $("<div>").append($.root().contents());
  const headings = content
    .find("h1,h2,h3")
    .slice(0, 12)
    .map((_, el) => clean($(el).text(), 240))
    .get();
  const h1 = content
    .find("h1")
    .map((_, el) => clean($(el).text(), 240))
    .get();
  const paragraphs = content.find("p");
  const answer = paragraphs
    .slice(0, 100)
    .toArray()
    .find((el) => {
      const text = $(el).text().trim();
      if (text.length < 40 || text.length > 600) return false;
      const previous = $(el).prev("h1,h2,h3,h4").text().trim();
      return (
        /[?？]$/u.test(previous) ||
        /^(?:in short|short answer|quick answer|answer|summary)\s*[:–—]/i.test(
          text,
        )
      );
    });
  const paidEvidence =
    content
      .find("p,small,span,strong,div")
      .slice(0, 60)
      .map((_, el) => {
        if ($(el).children("div,p,article,section").length) return null;
        const label = clean($(el).text(), 301);
        if (!label || label.length > 300) return null;
        return /^(?:(?:this (?:article|post|story) (?:is |was )?)?sponsored by \S|paid partnership with \S|(?:paid (?:advertisement|promotion|placement)|sponsored (?:article|post|content))[.!]?$)/i.test(
          label,
        )
          ? label
          : null;
      })
      .get()[0] ?? null;
  const children = content.contents().toArray();
  const nodes: ((typeof children)[number] | null)[] = children.reverse();
  const words: string[] = [];
  while (nodes.length) {
    const node = nodes.pop();
    if (node === null) words.push("\n");
    if (node?.type === "text") words.push(node.data.replace(/[\r\n]/g, " "));
    if (node?.type !== "tag") continue;
    if (/^(?:h[1-6]|p|li|div|section|tr|td|br|blockquote)$/.test(node.name)) {
      words.push("\n");
      nodes.push(null);
    }
    for (let i = node.children.length - 1; i >= 0; i--)
      nodes.push(node.children[i]!);
  }
  const blocks = words.join("");
  const text = clean(blocks, 60001) ?? "";
  const restricted =
    /\b(?:sign in|subscribe|log in|register) to (?:read|continue reading|unlock|view the full)|\bverify (?:that )?you(?:'re| are) (?:a )?human\b|checking your browser/i.test(
      text.slice(0, 1500),
    );
  return {
    text,
    blocks,
    headings,
    h1,
    paidEvidence,
    restricted,
    direct: answer ? clean($(answer).text(), 240) : null,
    editorial:
      articles.length === 1 ||
      (articles.length === 0 && paragraphs.length >= 2 && h1.length === 1),
    textLimit: text.length > 60000,
    hasCopy: paragraphs
      .toArray()
      .some((el) => $(el).text().trim().length >= 35),
  };
}

export function reviewArticle(
  input: PageAuditInput,
  page: URL,
  article: ReturnType<typeof passage>,
  complete: boolean,
): Review {
  if (
    !sameHost(input.url, page) ||
    /^\/(?:privacy(?:-policy)?|terms(?:-of-service)?|login|sign-?in|cart|checkout)(?:[/.]|$)/i.test(
      page.pathname,
    )
  )
    return {
      articleStatus: "outside_scope",
      articleEvidence:
        "The destination is on another site or is a policy or account page.",
    };
  if (!complete)
    return {
      articleStatus: "unknown",
      articleEvidence:
        "The readable HTML is incomplete. An omission cannot be verified.",
    };
  const entities = [
    {
      name: input.company,
      aliases: input.aliases,
      exclusions: input.exclusions,
    },
    ...input.products.map((name) => ({
      name,
      aliases: [],
      exclusions: input.exclusions,
    })),
  ];
  const matches = extractMentions(article.text, entities);
  const current = matches.find((m) => !m.review && m.kind === "name");
  const alias = matches.find((m) => !m.review && m.kind === "alias");
  const hit = current ?? alias;
  if (hit) {
    const snippet = clean(
      article.text.slice(Math.max(0, hit.start - 85), hit.end + 90),
      360,
    );
    return {
      articleStatus: current ? "included" : "correction",
      articleEvidence:
        (current
          ? "Current name found"
          : "Only an alias found. Check the name") +
        " · “" +
        snippet +
        "”",
    };
  }
  if (matches.length)
    return {
      articleStatus: "unknown",
      articleEvidence: "A possible brand mention needs manual review.",
    };
  if (!article.editorial)
    return {
      articleStatus: "unknown",
      articleEvidence:
        "The page has no identifiable article or editorial body.",
    };
  return {
    articleStatus: "verified_omission",
    articleEvidence:
      "The complete readable article contained no company, product or alias match.",
  };
}
