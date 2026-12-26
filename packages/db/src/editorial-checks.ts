import type { EditorialIssue } from "@repo/contracts";
import type { EditorialContext } from "./editorial-context";
import { words } from "./article-evidence-sources";
import {
  duplicateTitle,
  articleLayout,
  inventory,
  stopWords,
  urlSegment,
} from "./article-writer-plan";
import {
  editorialNumbers,
  inlineCode,
  inlineLink,
  proseLines,
  verifyNumbers,
} from "./editorial-check-numbers";
import { checkOriginality } from "./editorial-check-originality";
import { canonicalLinks, checkLinks } from "./editorial-check-links";
import { sectionBlocks } from "./editorial-judge-sections";
export { editorialSignature } from "./editorial-check-originality";
export { synchronizeArticle } from "./editorial-check-links";

const gates = new Set(
  "word_count thin_section single_h1 heading_hierarchy keyword_title keyword_intro keyword_stuffing metadata slug_shape duplicate_slug duplicate_title placeholder prohibited_claim fabricated_source sources_present invalid_link unsafe_markup faq_quality unsupported_number source_overlap owner_evidence opening_overlap heading_overlap phrase_overlap layout_summary layout_table internal_link disabled_block".split(
    " ",
  ),
);
const advisory = new Set(
  "keyword_h2 title_length description_length slug_filler".split(" "),
);
export function editorialScore(issues: EditorialIssue[]) {
  const weights = new Map<string, number>();
  for (const code of gates) weights.set(code, 3);
  for (const code of advisory) weights.set(code, 1);
  const failed = new Map<string, number>();
  for (const issue of issues) {
    const weight = Math.max(
      failed.get(issue.code) ?? 0,
      issue.severity === "block" ? 3 : 1,
    );
    weights.set(issue.code, weight);
    failed.set(issue.code, weight);
  }
  const sum = (m: Map<string, number>) =>
    [...m.values()].reduce((a, b) => a + b, 0);
  return Math.round(100 * (1 - sum(failed) / sum(weights)));
}

type Report = (
  code: string,
  message: string,
  passage?: string,
  warning?: boolean,
) => void;
function occurrences(tokens: string[], query: string[]) {
  if (!query.length) return 0;
  return tokens.filter(
    (w, i) => w === query[0] && query.every((q, j) => tokens[i + j] === q),
  ).length;
}
function inTitle(title: string[], query: string[]) {
  if (!query.length) return false;
  return title.some((w, i) => {
    if (w !== query[0]) return false;
    let index = i;
    for (const q of query.slice(1)) {
      const next = title.indexOf(q, index + 1);
      if (next < 0 || next > index + 3) return false;
      index = next;
    }
    return true;
  });
}
function metadata(ctx: EditorialContext, report: Report) {
  const { input, plan } = ctx;
  const { title, slug, description } = plan;
  if (!title.trim() || !description.trim())
    report("metadata", "Provide both a title and a search description.");
  if (title.length < 45 || title.length > 62)
    report(
      "title_length",
      `Title length is ${title.length} characters. Aim for 45–62.`,
      title,
      true,
    );
  if (description.length < 110 || description.length > 158)
    report(
      "description_length",
      `Search description is ${description.length} characters. Aim for 110–158.`,
      description,
      true,
    );
  const unchanged = input.target && urlSegment(input.target) === slug;
  if (
    (!unchanged &&
      !/^[\p{Ll}\p{Lo}\p{N}\p{M}]+(?:-[\p{Ll}\p{Lo}\p{N}\p{M}]+)*$/u.test(
        slug,
      )) ||
    (input.target && !unchanged) ||
    input.target !== plan.targetUrl
  )
    report(
      "slug_shape",
      "Use a lowercase, hyphenated slug for a new article. Retain the original URL for an update.",
      slug,
    );
  const parts = slug.split("-");
  if (
    parts.length >= 3 &&
    parts.filter((s) => stopWords.has(s)).length >= parts.length / 2
  )
    report(
      "slug_filler",
      "Choose a slug with more descriptive words.",
      slug,
      true,
    );
  const { slugs, titles } = inventory(input);
  if (!unchanged && slugs.has(slug.toLowerCase().normalize("NFC")))
    report("duplicate_slug", "Another page already uses this slug.", slug);
  if (duplicateTitle(title, titles))
    report(
      "duplicate_title",
      "The title overlaps another page. Make the angle distinct.",
      title,
    );
}

const generic =
  /\b(?:in today's|delve|landscape|navigate the|it(?:'s| is) important to note|whether you're a|game[- ]changer|unlock|elevate|seamless|robust|in conclusion|comprehensive guide|let's dive|look no further|ever-evolving|plays a crucial role|in the realm of|a testament to|it's worth noting|at the end of the day|when it comes to|in this (?:article|guide)|we'll explore)\b/gi;
const placeholder =
  /\b(?:lorem ipsum|todo|tbd|xxx|as an ai|as a language model|i (?:cannot|can.t|apologi[sz]e)|here is (?:the|a) (?:revised|updated|rewritten) (?:article|draft|version))\b|\[insert\b/i;

function proseChecks(ctx: EditorialContext, visible: string, report: Report) {
  const { input, plan } = ctx;
  const content = visible.replace(inlineLink, "$1");
  const phrases = new Map<string, string>();
  for (const line of [plan.description, ...content.split("\n")]) {
    if (placeholder.test(line))
      report(
        "placeholder",
        "Replace unfinished text and model instructions with final copy.",
        line,
      );
    for (const m of line.replaceAll("’", "'").matchAll(generic))
      phrases.set(m[0].toLowerCase(), line);
  }
  if (
    /(?:let me know if|feel free to (?:ask|reach out|let me know)|i hope (?:this|that) (?:helps|is helpful)|is there anything else|would you like me to)/i.test(
      content.slice(-400),
    )
  )
    report(
      "placeholder",
      "Remove the chat sign-off from the closing paragraph.",
      content.slice(-400),
    );
  for (const [phrase, line] of phrases)
    report(
      "generated_phrase",
      `Replace “${phrase}” with concrete language.`,
      line,
      phrases.size < 2,
    );
  const language = input.market.language;
  const tokens = words(content, language);
  for (const topic of input.profile.blockedTopics) {
    if (occurrences(tokens, words(topic, language)))
      report(
        "prohibited_claim",
        `Remove the project’s excluded topic “${topic}”.`,
        topic,
      );
  }
  const ownerFacts = [...input.ownerFacts, ...ctx.evidence.site.ownerFacts];
  if (!ownerFacts.length) return;
  const values = new Set(editorialNumbers(content, language));
  const present = new Set(tokens);
  const used = ownerFacts.some((f) => {
    if (editorialNumbers(f, language).some((n) => values.has(n))) return true;
    const terms = [
      ...new Set(
        words(f, language).filter(
          (w) => w.length >= 4 || /[\p{Script=Han}\p{Script=Thai}]/u.test(w),
        ),
      ),
    ];
    return (
      terms.length > 0 &&
      terms.filter((w) => present.has(w)).length >=
        Math.min(3, Math.ceil(terms.length * 0.6))
    );
  });
  if (!used)
    report(
      "owner_evidence",
      "Include one relevant piece of first-hand evidence from the owner.",
    );
}

function structuralChecks(ctx: EditorialContext, report: Report) {
  const { input, draft, plan } = ctx;
  const { language } = input.market;
  const { lines, unclosed } = proseLines(draft.markdown);
  const visible = lines.join("\n").replace(inlineCode, " ");
  const markup = [plan.title, plan.description, visible].join("\n");
  if (
    unclosed ||
    [...markup].some((c) => c.charCodeAt(0) < 9) ||
    /^\s*(?:---\s*$|(?:import|export)\s+|\[[^\]\n]+\]:)|<\s*[!/a-z]|[{}]|!\[/im.test(
      markup,
    ) ||
    markup
      .split("\n")
      .some((line) => (line.match(/(?<!\\)\*\*/g)?.length ?? 0) % 2)
  )
    report(
      "unsafe_markup",
      "Use balanced Markdown. Remove HTML, embedded media, executable markup and incomplete formatting.",
    );
  const tokenize = (s: string) =>
    words(s.replace(inlineLink, "$1").replace(inlineCode, " "), language);
  const tokens = tokenize(visible);
  const upper = Math.max(2200, Math.round(plan.targetWords * 1.4));
  if (tokens.length < 700 || tokens.length > upper)
    report(
      "word_count",
      `This draft has ${tokens.length} words. Keep it between 700 and ${upper} words.`,
    );
  const headings = [...visible.matchAll(/^ {0,3}(#{1,6})[ \t]+(.+)$/gm)];
  if (
    headings.filter((h) => h[1] === "#").length !== 1 ||
    lines[0]?.trim() !== "# " + plan.title
  )
    report(
      "single_h1",
      "Start with one H1 matching the article title.",
      lines[0],
    );
  const h2s = headings.filter((h) => h[1] === "##").map((h) => h[2]!.trim());
  if (
    !h2s.length ||
    new Set(h2s).size !== h2s.length ||
    headings.some(
      (h, i) => h[1]!.length > (headings[i - 1]?.[1]?.length ?? 0) + 1,
    )
  )
    report(
      "heading_hierarchy",
      "Use distinct H2 sections and descend one heading level at a time.",
    );
  const [start, ...sections] = sectionBlocks(visible);
  for (const section of sections) {
    const count = tokenize(section.text).length;
    if (count < 25)
      report(
        "thin_section",
        `“${section.heading}” contains ${count} words. Expand it to at least 25 useful words or combine it with another section.`,
        section.heading,
      );
  }
  const query = tokenize(input.keyword);
  if (!inTitle(tokenize(plan.title), query))
    report(
      "keyword_title",
      `Use the search words in “${input.keyword}” in order in the title.`,
      plan.title,
    );
  if (
    !occurrences(
      tokenize(visible.slice(visible.indexOf("\n"))).slice(0, 120),
      query,
    )
  )
    report(
      "keyword_intro",
      `Use “${input.keyword}” in the first 120 words after the title.`,
      start!.text.slice(0, 300),
    );
  if (!h2s.some((h) => occurrences(tokenize(h), query)))
    report(
      "keyword_h2",
      "Consider including the search phrase in a heading where it fits.",
      undefined,
      true,
    );
  const repeats = occurrences(tokens, query);
  if (repeats >= 4 && repeats * query.length > tokens.length * 0.03)
    report(
      "keyword_stuffing",
      `The search phrase appears ${repeats} times. Reduce repetition.`,
      input.keyword,
    );
  const table = (text: string) =>
    text.split("\n").some((line, index, all) => {
      if (!line.includes("|") || !all[index - 1]?.includes("|")) return false;
      const cells = line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|");
      return cells.length > 1 && cells.every((c) => /^:?-+:?$/.test(c.trim()));
    });
  const summary = /^>\s*\*\*TL;DR/i.test(start!.text);
  if (plan.layout.summary && !input.disabledBlocks.includes("tldr") && !summary)
    report(
      "layout_summary",
      "Open with a TL;DR blockquote that answers the question.",
      start!.text.slice(0, 300),
    );
  const layout = articleLayout(
    input.runId,
    plan.archetype,
    plan.faq,
    input.disabledBlocks,
  );
  if (layout.table && !table(start!.text))
    report(
      "layout_table",
      "Place the planned comparison table before the first H2.",
      start!.text.slice(0, 300),
    );
  if (!table(visible) && !/^ {0,3}(?:[-+*]|\d+[.)])\s+\S/m.test(visible))
    report(
      "required_list",
      "Include a useful list or table.",
      undefined,
      plan.archetype !== "comparison",
    );
  if (
    (input.disabledBlocks.includes("faq") && draft.faq.length) ||
    (input.disabledBlocks.includes("tldr") && summary) ||
    (input.disabledBlocks.includes("comparison_table") && table(visible)) ||
    input.disabledArchetypes.includes(plan.archetype)
  )
    report(
      "disabled_block",
      "Remove content excluded by this project’s writing preferences.",
    );
  for (const q of draft.faq) {
    if (
      !q.question.trim() ||
      (!/^(?:my|th|lo|km)\b/i.test(language) && !/[?？؟]$/.test(q.question)) ||
      tokenize(q.answer).length < 8
    )
      report(
        "faq_quality",
        "Use a complete question and answer it with at least eight words.",
        q.question,
      );
  }
  if (
    plan.layout.faq &&
    !input.disabledBlocks.includes("faq") &&
    !draft.faq.length
  )
    report(
      "faq_missing",
      "The planned FAQ was omitted because it lacks supported answers.",
      undefined,
      true,
    );
  proseChecks(ctx, visible, report);
}

export function editorialChecks(ctx: EditorialContext) {
  const issues: EditorialIssue[] = [],
    fixes: string[] = [];
  const report: Report = (code, message, passage, warning) =>
    issues.push({
      code,
      message,
      passage,
      severity: warning ? "warning" : "block",
    });
  const { plan } = ctx;
  if (ctx.draft.markdown.length > 200000) {
    report("word_count", "Reduce the article to at most 200,000 characters.");
    return { issues, fixes, plan, draft: ctx.draft, score: 0 };
  }
  const canonical = canonicalLinks(ctx);
  if (canonical !== ctx.draft.markdown)
    fixes.push("Resolved internal links to their verified website URLs.");
  const markdown = verifyNumbers(
    { ...ctx, draft: { ...ctx.draft, markdown: canonical } },
    issues,
    fixes,
  );
  const updated = { ...ctx, draft: { ...ctx.draft, markdown } };
  metadata(updated, report);
  structuralChecks(updated, report);
  checkOriginality(updated, issues);
  const draft = checkLinks(updated, issues, fixes);
  return { issues, fixes, draft, plan, score: editorialScore(issues) };
}
