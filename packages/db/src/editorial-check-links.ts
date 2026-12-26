import {
  linkCandidates,
  safeUrl,
  type ArticleDraft,
  type EditorialIssue,
} from "@repo/contracts";
import { belongsTo, candidateDepth, pageKey } from "./article-evidence-sources";
import { inlineCode, inlineLink, proseLines } from "./editorial-check-numbers";
import type { EditorialContext } from "./editorial-context";
import { syncFaq } from "./editorial-judge-sections";

const key = (raw: string) => (safeUrl(raw) ? pageKey(raw) : "");
const safe = (url: string) =>
  safeUrl(url) && !/[<>{}"[\]]|&(?:#|\w+;)/.test(url);
const encode = (s: string) => s.replaceAll("(", "%28").replaceAll(")", "%29");
const linksOf = (text: string) =>
  text.replace(inlineCode, "").matchAll(inlineLink);
type Citation = ArticleDraft["citations"][number];

function destinations({ input, evidence }: EditorialContext) {
  const map = new Map<string, Omit<Citation, "section">>();
  const own = input.profile.domain;
  const target = key(input.target ?? "");
  const { site } = evidence;
  function add(
    url: string,
    title: string | null,
    factIds: string[],
    internal: boolean,
  ) {
    if (
      !safe(url) ||
      key(url) === target ||
      belongsTo(new URL(url).hostname, own) !== internal ||
      (internal && !input.internalLinks)
    )
      return;
    map.set(encode(url), {
      url: encode(url),
      title: title || new URL(url).hostname,
      factIds,
      internal,
    });
  }
  add(new URL("/", input.profile.url).href, site.name, [], true);
  for (const p of [...input.pages, ...input.history.pages])
    add(p.url, p.title, [], true);
  for (const p of site.pages) add(p.url, p.title, ["S" + p.n], true);
  for (const s of evidence.sources) {
    const internal = belongsTo(s.host, own);
    const factIds = evidence.facts
      .filter((f) => f.url === s.url)
      .map((f) => f.id);
    add(s.url, s.title, factIds, internal);
  }
  return map;
}

export function canonicalLinks(ctx: EditorialContext) {
  const map = destinations(ctx);
  const home = new Map(
    [...map.values()].filter((d) => d.internal).map((d) => [key(d.url), d.url]),
  );
  const { markdown } = ctx.draft;
  const root = new URL("/", ctx.input.profile.url).href;
  if (map.has(root)) home.set(key(root), root);
  const { lines } = proseLines(markdown);
  return markdown
    .split("\n")
    .map((line, i) => {
      if (!lines[i]) return line;
      return line.replace(
        /`+[^`\n]*`+|\[([^[\]\n]*)\]\(([^()\n]*)\)/gu,
        (full, label: string | undefined, url: string | undefined) => {
          if (!url || (!safe(url) && !/^\/(?![\\/])[^\s\\<>]*$/.test(url)))
            return full;
          const to = URL.parse(url, ctx.evidence.site.url);
          const target = to && !to.port && home.get(key(to.href));
          return target ? "[" + label + "](" + target + ")" : full;
        },
      );
    })
    .join("\n");
}
function references(
  ctx: EditorialContext,
  issues: EditorialIssue[],
  insertions?: Map<string, string>,
) {
  const map = destinations(ctx);
  const draft = syncFaq(ctx.draft, ctx.draft.markdown);
  let section = ctx.plan.title;
  const citations: Citation[] = [];
  const lines = proseLines(draft.markdown).lines;
  const faq = new Set(draft.faq.map((q) => q.question));
  for (const line of lines) {
    if (line.startsWith("## ")) section = line.slice(3).trim();
    const question = line.replace(/^###\s+|^\*\*|\*\*$/g, "").trim();
    if (faq.has(question)) section = question;
    const prose = line.replace(inlineCode, "");
    if (
      /\]\s*\(|\[[fS]?\d+\]|https?:\/\/|\[[^[\]]+\]\[/.test(
        prose.replace(inlineLink, " "),
      )
    )
      issues.push({
        severity: "block",
        code: "invalid_link",
        message:
          "Use a complete inline link to an approved source instead of a raw URL, unknown reference or unfinished link.",
        passage: line,
      });
    for (const match of prose.matchAll(inlineLink)) {
      const url = match[2]!;
      const destination = map.get(url);
      if (!destination || !match[1]?.trim()) {
        issues.push({
          severity: "block",
          code: "invalid_link",
          message:
            "Link to a verified page or source using meaningful text. Remove self-links and unknown destinations.",
          passage: match[0],
        });
        continue;
      }
      if (citations.some((c) => c.section === section && c.url === url))
        continue;
      const prior = draft.citations.find(
        (c) => c.section === section && c.url === url,
      );
      const ids = prior?.factIds.filter((id) =>
        destination.factIds.includes(id),
      );
      const anchor =
        insertions?.get(url) ??
        draft.citations.find(
          (c) => c.url === url && c.insertedAnchor === match[1],
        )?.insertedAnchor;
      citations.push({
        ...(destination.internal && anchor && anchor === match[1]
          ? { insertedAnchor: anchor }
          : {}),
        ...destination,
        section,
        factIds: ids?.length ? ids : destination.factIds,
      });
    }
  }
  return { ...draft, citations };
}
export function synchronizeArticle(ctx: EditorialContext): ArticleDraft {
  return references(
    { ...ctx, draft: { ...ctx.draft, markdown: canonicalLinks(ctx) } },
    [],
  );
}

function addLinks(
  ctx: EditorialContext,
  fixes: string[],
  insertions: Map<string, string>,
) {
  const { input, evidence, draft } = ctx;
  if (!input.internalLinks) return draft.markdown;
  const lines = proseLines(draft.markdown).lines;
  const existing = new Set(
    [...linksOf(lines.join("\n"))].map((m) => key(m[2]!)),
  );
  const own = input.profile.domain;
  const candidates = linkCandidates(input.pages);
  for (const p of evidence.site.pages)
    if (!candidates.some((c) => c.url === p.url))
      candidates.push({ url: p.url, title: p.title, keywords: [] });
  const segments = draft.markdown.split("\n");
  const plain = lines.map((line) =>
    /^\s*#/.test(line)
      ? ""
      : line.replace(
          /`+[^`\n]*`+|\[[^[\]\n]*\]\([^()\n]*\)|&(?:\w+|#\d+);/g,
          (m) => " ".repeat(m.length),
        ),
  );
  let count = new Set(
    draft.citations
      .filter((c) => c.insertedAnchor && existing.has(key(c.url)))
      .map((c) => key(c.url)),
  ).size;
  for (const { url, title, keywords } of candidates) {
    if (count >= 5) break;
    if (
      !safe(url) ||
      !belongsTo(new URL(url).hostname, own) ||
      !candidateDepth(new URL(url)) ||
      existing.has(key(url)) ||
      key(input.target ?? "") === key(url)
    )
      continue;
    const labels = [title, ...keywords]
      .map((s) => s.trim())
      .filter((s) => s.length >= 3 && !/[[\]`\n|*]/.test(s))
      .sort((a, b) => b.length - a.length);
    for (const label of labels) {
      const phrase = new RegExp(
        String.raw`(?<![\p{L}\p{M}\p{N}])${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\p{L}\p{M}\p{N}])`,
        "iu",
      );
      const i = plain.findIndex((txt) => phrase.test(txt));
      if (i < 0) continue;
      const result = phrase.exec(plain[i]!)!;
      const { index } = result;
      const anchor = result[0];
      const after = index + anchor.length;
      const link = `[${anchor}](${encode(url)})`;
      const line = segments[i]!;
      segments[i] = line.slice(0, index) + link + line.slice(after);
      plain[i] =
        plain[i]!.slice(0, index) +
        " ".repeat(link.length) +
        plain[i]!.slice(after);
      fixes.push(`Linked “${anchor}” to ${url}.`);
      insertions.set(encode(url), anchor);
      existing.add(key(url));
      count++;
      break;
    }
  }
  return segments.join("\n");
}
export function checkLinks(
  ctx: EditorialContext,
  issues: EditorialIssue[],
  fixes: string[],
) {
  const { evidence, input } = ctx;
  const insertions = new Map<string, string>();
  const markdown = addLinks(ctx, fixes, insertions);
  const draft = references(
    { ...ctx, draft: { ...ctx.draft, markdown } },
    issues,
    insertions,
  );
  const external = new Set<string>();
  for (const source of evidence.sources) {
    const url = URL.parse(source.url);
    if (url && belongsTo(url.hostname, input.profile.domain)) continue;
    const page = key(source.url);
    if (
      !page ||
      !url?.pathname.replaceAll("/", "") ||
      external.has(page) ||
      /^(?:www\.)?(?:example\.(com|edu|net|org)|(?:sample|test|foo|bar|placeholder|domain|mysite|website|yourdomain|yourwebsite|company|yoursite|site)\.com)$/i.test(
        url.hostname,
      )
    ) {
      issues.push({
        code: "fabricated_source",
        severity: "block",
        message: "Use unique, specific source pages in the evidence sheet.",
        passage: source.url,
      });
      continue;
    }
    external.add(page);
  }
  const attached = draft.citations.some(
    (c) => !c.internal && c.factIds.length && external.has(key(c.url)),
  );
  if ((input.requireSources && external.size < 2) || !attached)
    issues.push({
      code: "sources_present",
      severity: input.requireSources ? "block" : "warning",
      message:
        external.size < 2 && input.requireSources
          ? "Research at least two distinct external sources."
          : "Cite a specific external source alongside the factual claim.",
    });
  const related = evidence.site.pages.filter(
    (p) =>
      safe(p.url) &&
      belongsTo(new URL(p.url).hostname, input.profile.domain) &&
      key(p.url) !== key(input.target ?? "") &&
      candidateDepth(new URL(p.url)),
  );
  const first = related[0];
  if (
    !input.internalLinks ||
    !first ||
    draft.citations.some((c) => related.some((p) => key(p.url) === key(c.url)))
  )
    return draft;
  if (ctx.round < 2 || issues.some((i) => i.severity === "block")) {
    issues.push({
      code: "internal_link",
      severity: "block",
      message: `Link to “${first.title}” (${first.url}) where readers would benefit from more detail.`,
    });
    return draft;
  }
  const label =
    first.title
      .split(" · ")[0]!
      .replace(/[[\]{}<>`\n|*]/g, "")
      .trim() || new URL(first.url).hostname;
  const end = draft.faqHeading
    ? markdown.lastIndexOf("\n## " + draft.faqHeading)
    : -1;
  const pos = end < 0 ? markdown.length : end;
  const linked =
    markdown.slice(0, pos).trimEnd() +
    `\n\n[${label}](${encode(first.url)})\n` +
    markdown.slice(pos);
  fixes.push(`Added a closing link to ${first.url}.`);
  return references({ ...ctx, draft: { ...draft, markdown: linked } }, issues);
}
