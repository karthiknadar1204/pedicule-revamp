import {
  safeUrl,
  type ArticleSubmission,
  type EvidenceSheet,
} from "@repo/contracts";
import { ArticlePark } from "./article-runtime";
import { articleSlug, duplicateTitle } from "./article-writer-plan";
import { eligibleHost, pageKey } from "./article-evidence-sources";
import { normalizeKeyword } from "./research-choices-math";

type SubmissionSite = {
  language: string;
  domain: string;
  intent: string;
  requireSources: boolean;
  internalLinks: boolean;
  latinSlugs: boolean;
  titles: string[];
  slugs: string[];
  pages: string[];
  disabledBlocks: string[];
};

const sourceKey = (s: string) => pageKey(s) + new URL(s).search;
const plainMarkdown = (s: string) =>
  s.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, "").replace(/`[^`\n]*`/g, "");
const references = /\[(\d+)\](?!\()|\[[^\]\n]*\]\(([^)\s]+)\)/g;

export function checkSubmission(
  article: ArticleSubmission,
  site: SubmissionSite,
) {
  const blocking: { id: string; fix: string }[] = [];
  const issue = (id: string, fix: string) => {
    if (!blocking.some((b) => b.id === id)) blocking.push({ id, fix });
  };
  const markdown = article.markdown.replace(/\r\n/g, "\n");
  const faq = article.faq ?? [];
  const all = [markdown, ...faq.map((q) => q.question + "\n" + q.answer)].join(
    "\n\n",
  );
  const prose = plainMarkdown(markdown);
  const visible = plainMarkdown(all);
  if ((all.match(/^```/gm)?.length ?? 0) % 2 !== 0)
    issue("code-fences-closed", "Close each fenced code block.");
  if (
    /(^---\s*$|^\s*(?:import|export)\s|<[/!a-z]|[{}]|!\[|\]\s*\(\s*(?:javascript|data):|^\s*\[[^\]]+\]:)/im.test(
      visible,
    )
  )
    issue(
      "mdx-safe",
      "Remove frontmatter, raw HTML, code expressions, reference definitions and embedded media from prose.",
    );
  if (/\b(?:lorem ipsum|todo|tbd|xxx)\b|\[insert\b/i.test(visible))
    issue(
      "no-placeholder-text",
      "Replace draft placeholders with specific information.",
    );
  const headings = [...prose.matchAll(/^(#{1,6})[ \t]+(.+)$/gm)];
  if (
    headings.filter((m) => m[1] === "#").length !== 1 ||
    !prose.startsWith("# " + article.title + "\n")
  )
    issue("single-h1", "Start with the supplied title as the only H1.");
  if (
    headings.some(
      (h, i) => h[1]!.length > (headings[i - 1]?.[1]?.length ?? 0) + 1,
    )
  )
    issue("heading-hierarchy", "Use each heading level in order.");
  const sections = headings.filter((m) => m[1] === "##");
  if (
    sections.length < 3 ||
    sections.length > 9 ||
    new Set(sections.map((s) => s[2])).size !== sections.length
  )
    issue(
      "sections",
      "Provide three to nine distinct H2 sections. Supply any FAQ separately.",
    );
  const tokenizer = new Intl.Segmenter(site.language, { granularity: "word" });
  const words = (s: string) =>
    [...tokenizer.segment(s.toLowerCase().replace(/\]\([^)]*\)/g, "]"))]
      .filter((t) => t.isWordLike)
      .map((t) => t.segment);
  const body = words(prose.slice(prose.indexOf("\n") + 1));
  const keyword = words(article.primary_keyword);
  const occurrences = body.filter(
    (word, i) =>
      word === keyword[0] && keyword.every((p, j) => body[i + j] === p),
  ).length;
  if (body.length < 900 || body.length > 2500)
    issue(
      "word-count-band",
      `The body contains ${body.length} words. Aim for 900 to 2,500 words of useful content.`,
    );
  if (
    sections.some(
      (section, i) =>
        words(
          prose.slice(
            section.index + section[0].length,
            sections[i + 1]?.index,
          ),
        ).length < 25,
    )
  )
    issue(
      "section-substance",
      "Expand each H2 to at least 25 words or merge thin sections.",
    );
  if (
    !keyword.length ||
    !normalizeKeyword(article.title).includes(
      normalizeKeyword(article.primary_keyword),
    )
  )
    issue(
      "keyword-in-title",
      "Include the exact primary keyword in the title.",
    );
  if (
    !keyword.length ||
    !body.slice(0, 120).join(" ").includes(keyword.join(" "))
  )
    issue(
      "keyword-in-intro",
      "Answer the primary query in the opening 120 words using the exact phrase.",
    );
  if (occurrences >= 4 && occurrences * keyword.length > body.length * 0.03)
    issue("no-keyword-stuffing", "Reduce repetitions of the primary keyword.");
  if (articleSlug(article.slug, site.latinSlugs) !== article.slug)
    issue(
      "slug-shape",
      "Use a short lower-case hyphenated slug following this site's writing system.",
    );
  if (site.slugs.includes(article.slug))
    issue("slug-not-colliding", "Use a unique slug for a new page.");
  if (duplicateTitle(article.title, site.titles))
    issue(
      "title-not-near-duplicate",
      "Choose a title distinct from existing pages and articles.",
    );
  if (faq.length && site.disabledBlocks.includes("faq"))
    issue(
      "faq-disabled",
      "Remove the FAQ to respect this site's content preferences.",
    );
  if (
    faq.some(
      (q) =>
        (!site.language.startsWith("th") && !/[?？؟]$/.test(q.question)) ||
        words(q.answer).length < 8,
    )
  )
    issue(
      "faq-quality",
      "Write complete questions and answer each with at least eight words.",
    );
  const sources = article.sources ?? [];
  const external = new Set<string>();
  for (const item of sources) {
    const u = URL.parse(item.url);
    if (
      !u ||
      !safeUrl(item.url) ||
      u.port ||
      u.pathname === "/" ||
      /(^|\.)(?:example\.(?:com|org|net|edu)|localhost|invalid|test|example|placeholder\.com)$/.test(
        u.hostname,
      ) ||
      !eligibleHost(u.hostname, u.pathname, site.domain, site.intent)
    ) {
      issue(
        "sources-authenticity",
        "Use public HTTP(S) article URLs from eligible independent sources.",
      );
      continue;
    }
    external.add(sourceKey(item.url));
  }
  if (site.requireSources && external.size < 2)
    issue("sources-present", "Include at least two distinct external sources.");
  const linked = new Set<string>();
  const internal = new Set(site.pages.filter(safeUrl).map(sourceKey));
  for (const match of visible.matchAll(references)) {
    const url = match[1] ? sources[Number(match[1]) - 1]?.url : match[2];
    if (url && safeUrl(url)) {
      const key = sourceKey(url);
      if (external.has(key)) {
        linked.add(key);
        continue;
      }
      if (site.internalLinks && internal.has(key)) continue;
    }
    issue(
      "links-well-formed",
      "Link only known website pages and supplied external sources. Each numbered citation must match its source position.",
    );
  }
  if (external.size !== linked.size)
    issue(
      "sources-linked",
      "Cite each source inline using a Markdown link or its numbered marker.",
    );
  return blocking;
}

export function submittedBody(
  article: ArticleSubmission,
  sheet: EvidenceSheet,
) {
  const sources = article.sources ?? [];
  const reviewed = new Map(sheet.sources.map((s) => [sourceKey(s.url), s]));
  for (const { url } of sources)
    if (!reviewed.has(sourceKey(url)))
      throw new ArticlePark(
        "No verified evidence was found for the submitted source " +
          url +
          ". Replace or remove this citation before resubmitting.",
      );
  const body = [article.markdown];
  if (article.faq?.length)
    body.push(
      "## FAQ",
      ...article.faq.map((f) => "**" + f.question + "**\n\n" + f.answer),
    );
  return body.join("\n\n").replace(/\[(\d+)\](?!\()/g, (_, index: string) => {
    const submitted = sources[Number(index) - 1];
    const source = submitted && reviewed.get(sourceKey(submitted.url));
    if (!source)
      throw new ArticlePark("A submitted citation has no supporting source.");
    return "[" + source.n + "]";
  });
}
