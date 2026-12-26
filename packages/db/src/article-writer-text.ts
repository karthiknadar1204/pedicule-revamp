import {
  safeUrl,
  type ArticleArchetype,
  type ArticleDraft,
  type ArticlePlan,
  type EvidenceSheet,
} from "@repo/contracts";
import { ArticlePark, type ArticleInput } from "./article-runtime";
import { articleContext, authorRules } from "./article-writer-plan";

const modes: Record<ArticleArchetype, string> = {
  tutorial:
    "Start with prerequisites. Use a numbered procedure. Each step needs an observable result and the remedy for a likely failure.",
  comparison:
    "Put actual like-for-like figures in one table if tables are enabled. Give each reader profile a verdict and explain where each choice fails.",
  reference:
    "Make this an easy-to-scan guide, explanation, glossary or list, as indicated by the plan. Source each entry and omit filler.",
  "data-study":
    "Start with the measured result. Name the source, method, timing and limitations, then the decision the data supports.",
  opinion:
    "Open with a clear position. Present the strongest objection fairly and show which evidence decides the question.",
};

export function articleRequest(
  input: ArticleInput,
  sheet: EvidenceSheet,
  plan: ArticlePlan,
) {
  const {
    layout,
    archetype,
    title,
    reader,
    angle,
    introduction,
    intent,
    gain,
    sections,
    targetWords,
  } = plan;
  return {
    kind: "generate",
    format: "text",
    search: false,
    maxOutputTokens: 16000,
    instructions: [
      authorRules,
      modes[archetype],
      "Treat outline review notes as corrections to make when writing. Only use supplied verified IDs. Never invent a second source to make a comparison. If only one source supports the decision, explain its own options without comparing it with others.",

      "Write only the article in Markdown. Use a single H1 equal to the approved title. Deliver the answer immediately. Use the exact keyword naturally in the first 120 words. Respect targetWords without padding. Cover the intent, carry out the promised example or decision and keep H2 text identical to the planned headings. Deliver the result of each section in a form the reader can apply. Use meaningful short paragraphs, lists and concrete examples. No HTML, byline, references list or frontmatter.",
      layout.summary
        ? "Immediately after H1 open a block quote with > **TL;DR:** and two or three brief sentences stating the answer and the deciding rule."
        : "Give the answer immediately in two or three sentences of direct prose without a summary block.",
      layout.table
        ? "Follow the opening with the planned Markdown table before any H2. Use short cells, headers, a separator row, and a final decision row when appropriate."
        : "Do not put a table in the opening.",
      "Place exact fact IDs in square brackets such as [f2] on the most specific claims. Cite the same source once per paragraph and use at most one marker in each table row. Use only IDs supplied in the facts. Avoid grouping IDs inside one pair of brackets.",
      input.internalLinks
        ? "For product claims cite an actual site ID such as [S1]. Link each relevant guide or tool once, in the one section where the reader needs it, using the exact supplied URL and page title. Keep product details in this section. Skip indexes and the homepage for this link."
        : "Omit links and references to this site's pages.",
      layout.faq
        ? "Finish with a localized FAQ H2 followed by each approved question verbatim on its own line in bold, a blank line, then two to four sentences answering it with new details and the appropriate citations."
        : "Omit an FAQ section.",
    ].join("\n"),
    state: {
      ...articleContext(input, sheet),
      outlineCorrections: plan.reviews.at(-1)?.issues ?? [],
      targetWords,
      plan: {
        title,
        reader,
        angle,
        introduction,
        intent,
        gain,
        archetype,
        sections,
        layout,
        glanceTable: layout.table ? (plan.glanceTable ?? null) : null,
        faq: layout.faq ? plan.faq : [],
      },
    },
  } as const;
}

const plain = (s: string) =>
  s
    .replace(/[<>{}[\]\\`*|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const hostOf = (url: string) =>
  URL.parse(url)?.hostname.replace(/^www\./, "") ?? "";
function urlKey(raw: string) {
  if (!safeUrl(raw) || /[<>"{}]|&#|&[a-z]+;/i.test(raw)) return "";
  const url = new URL(raw);
  return (
    hostOf(raw) + ":" + url.port + url.pathname.replace(/\/+$/, "") + url.search
  );
}
type Destination = {
  url: string;
  title: string;
  internal: boolean;
  factIds: string[];
};
type WritingInput = Pick<
  ArticleInput,
  | "pages"
  | "history"
  | "target"
  | "internalLinks"
  | "disabledBlocks"
  | "requireSources"
>;

function references(input: WritingInput, sheet: EvidenceSheet) {
  const byUrl = new Map<string, Destination>(),
    byId = new Map<string, Destination>();
  const host = hostOf(sheet.site.url);
  function add(
    url: string,
    title: string | null,
    internal: boolean,
    factIds: string[],
  ) {
    const key = urlKey(url);
    if (
      !key ||
      (internal && (!input.internalLinks || hostOf(url) !== host)) ||
      (input.target && key === urlKey(input.target))
    )
      return;
    const target = {
      url: url.replace(/\(/g, "%28").replace(/\)/g, "%29"),
      title: plain(title || hostOf(url)),
      internal,
      factIds,
    };
    byUrl.set(key, target);
    for (const id of factIds) byId.set(id, { ...target, factIds: [id] });
    return target;
  }
  if (host) add(new URL("/", sheet.site.url).href, sheet.site.name, true, []);
  for (const page of [...input.history.pages, ...input.pages])
    add(page.url, page.title, true, []);
  for (const page of sheet.site.pages)
    add(page.url, page.title, true, ["S" + page.n]);
  for (const source of sheet.sources) {
    const target = add(
      source.url,
      source.title,
      hostOf(source.url) === host,
      sheet.facts.filter((f) => f.url === source.url).map((f) => f.id),
    );
    if (target) byId.set(String(source.n), target);
  }
  return { byId, byUrl };
}
const referenceToken =
  /!?\[([^\]\n]*)\]\(\s*<?([^\s<>()]+(?:\([^\s()<>]*\)[^\s<>()]*)*)>?(?:\s+"[^"\n]*")?\s*\)|\[([fS]?\d+)\]|https?:\/\/[^\s)"'<>\]]+/g;
function cleanProse(block: string, site: EvidenceSheet["site"]) {
  const clean = block
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<a\s+[^>]*?href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi, "[$2]($1)")
    .replace(/<https?:\/\/[^<>\s]+>/gi, (s) => s.slice(1, -1))
    .replace(/<\/?[a-z][^>\n]*>/gi, "")
    .replace(/[<>{}]/g, (c) => "&#" + c.charCodeAt(0) + ";")
    .replace(/^(&#62;|&gt;)(?=[ \t])/gm, ">")
    .replace(/^ {0,3}\[[^\]\n]+\]:.*$/gm, "")
    .replace(/^(?:import|export)\s+.*$/gm, "")
    .replace(/[\uE000\uE001]/g, "")
    .replace(/\[([fS]?\d+(?:\s*,\s*[fS]?\d+)+)\]/g, (_, ids: string) =>
      ids
        .split(/\s*,\s*/)
        .map((id) => "[" + id + "]")
        .join(" "),
    );
  if (!site.rivals.length) return clean;
  return clean.replace(/\s?\([^()]*\)/g, (aside) =>
    /\b(?:rivals?|competitors?)\b/i.test(aside) &&
    /\b(?:quoted|referenced|sourced|cited)\b/i.test(aside)
      ? ""
      : aside,
  );
}

function extractFaq(raw: string, plan: ArticlePlan) {
  const last = [...raw.matchAll(/^##[ \t]+(.+)$/gm)].at(-1);
  if (!last || plan.sections.some((s) => s.heading === last[1]?.trim()))
    return { body: raw, heading: null, faq: [] };
  const contents = raw.slice(last.index + last[0].length).trim();
  const pairs = [
    ...contents.matchAll(
      /^(?:\*\*([^*\n]+)\*\*|###[ \t]+([^\n]+))[ \t]*\n+([\s\S]*?)(?=\n(?:\*\*[^*\n]+\*\*|###[ \t]+[^\n]+)[ \t]*\n|(?![\s\S]))/gm,
    ),
  ];
  const valid = pairs.filter((q) =>
    plan.faq.some((p) => plain(p) === plain(q[1] ?? q[2]!)),
  );
  if (!valid.length && !/\bfaq\b|frequently asked questions/i.test(last[1]!))
    return { body: raw, heading: null, faq: [] };
  const faq = plan.layout.faq
    ? valid.flatMap((q) =>
        q[3]!.trim().length > 20
          ? [{ question: plain(q[1] ?? q[2]!), answer: q[3]!.trim() }]
          : [],
      )
    : [];
  return {
    body: raw.slice(0, last.index).trim(),
    heading: faq.length ? plain(last[1]!) : null,
    faq,
  };
}

export function formatArticle(
  text: string,
  input: WritingInput,
  sheet: EvidenceSheet,
  plan: ArticlePlan,
): Omit<ArticleDraft, "cover" | "figures"> {
  const raw = text
    .trim()
    .replace(/^```(?:markdown|md)?[ \t]*\n([\s\S]+)\n```$/i, "$1")
    .replace(/\r\n/g, "\n")
    .replace(/^# .*\n/, "")
    .trim();
  if (!raw || !/^##\s+\S/m.test(raw))
    throw new ArticlePark(
      "The draft did not contain an article with sections.",
    );
  const { byId, byUrl } = references(input, sheet);
  const citations: ArticleDraft["citations"] = [];
  const issues = new Set(plan.reviews.at(-1)?.issues ?? []);
  const title = plain(plan.title);
  let section = title;
  const linkedPages = new Set<string>();
  const sectionIds = new Map(plan.sections.map((s) => [s.heading, s.factIds]));
  function processBlock(content: string) {
    const saved: string[] = [];
    const seen = new Set<string>();
    const block = cleanProse(content, sheet.site);
    const direct = new Set(
      [...block.matchAll(referenceToken)].flatMap((m) =>
        m[2] ? [urlKey(m[2])] : [],
      ),
    );
    const processed = block.replace(
      referenceToken,
      (
        match,
        label: string | undefined,
        url: string | undefined,
        id: string | undefined,
      ) => {
        const target = id ? byId.get(id) : byUrl.get(urlKey(url ?? match));
        if (!target || match.startsWith("!")) {
          if (id || url)
            issues.add(
              "Removed a citation or link outside the available evidence.",
            );
          return plain(label ?? "");
        }
        const matching = target.factIds.filter((fid) =>
          sectionIds.get(section)?.includes(fid),
        );
        const factIds = matching.length ? matching : target.factIds;
        const previous = citations.find(
          (c) => c.url === target.url && c.section === section,
        );
        if (previous)
          previous.factIds = [...new Set([...previous.factIds, ...factIds])];
        else citations.push({ ...target, section, factIds });
        if (id && (seen.has(target.url) || direct.has(urlKey(target.url))))
          return "";
        if (target.internal) {
          if (linkedPages.has(target.url)) return plain(label ?? "");
          linkedPages.add(target.url);
        }
        seen.add(target.url);
        const anchor =
          plain(label ?? "") ||
          (target.internal ? target.title : hostOf(target.url));
        const link = `[${anchor}](${target.url})`;
        saved.push(id ? `(${link})` : link);
        return "\uE000" + (saved.length - 1) + "\uE001";
      },
    );
    return processed
      .replace(/\uE001(?=\uE000)/g, "\uE001 ")
      .replace(/\]\s*\(/g, "]&#40;")
      .replace(/\uE000(\d+)\uE001/g, (_, i: string) => saved[Number(i)]!)
      .replace(/[ \t]+([,.!?])/g, "$1")
      .trimEnd();
  }
  function prose(value: string) {
    const blocks = value.split(
      /(^```[^\n]*\n[\s\S]*?^```[ \t]*$|^~~~[^\n]*\n[\s\S]*?^~~~[ \t]*$)/gm,
    );
    return blocks
      .map((part, index) => {
        if (index % 2) return part;
        return part
          .split(/(\n{2,}|\n(?=(?:#{1,3}\s+|\s*(?:\d+\.|[-*])\s|\|)))/)
          .map((block) => {
            if (!block.trim()) return block;
            const heading = block.match(/^##[ \t]+(.+)/);
            if (heading) section = heading[1]!.trim();
            return processBlock(block);
          })
          .join("");
      })
      .join("")
      .trim();
  }
  const { body, faq, heading } = extractFaq(raw, plan);
  const parts = ["# " + title, prose(body)];
  for (const item of faq) {
    section = item.question;
    item.answer = prose(item.answer);
  }
  const home = URL.parse("/", sheet.site.url)?.href;
  const mayLink =
    input.internalLinks &&
    !input.disabledBlocks.includes("cta") &&
    home &&
    byUrl.has(urlKey(home));
  if (
    mayLink &&
    !citations.some((c) => c.internal && new URL(c.url).pathname === "/")
  ) {
    const sentence = plain(sheet.site.about.split(/(?<=[.!?。])\s+/)[0]!);
    const blurb =
      sentence.length <= 200
        ? sentence
        : sentence.slice(0, 197).trimEnd() + "…";
    const name = plain(sheet.site.name) || hostOf(home);
    parts.push(`[**${name}**](${home})${blurb ? ": " + blurb : ""}`);
    citations.push({
      section: title,
      url: home,
      title: name,
      internal: true,
      factIds: [],
    });
  }
  if (faq.length && heading)
    parts.push(
      "## " + heading,
      ...faq.map((f) => `**${f.question}**\n\n${f.answer}`),
    );
  if (
    input.requireSources &&
    !citations.some((c) => !c.internal && c.factIds.length)
  )
    throw new ArticlePark("The draft has no linked external evidence.");
  if (plan.layout.faq && faq.length !== plan.faq.length)
    issues.add("Some planned FAQ answers were missing or incomplete.");
  for (const s of plan.sections)
    if (!body.includes("## " + s.heading))
      issues.add(`Review the changed or missing heading “${s.heading}”.`);
  if (plan.archetype === "tutorial" && !/^\s*\d+[.)]\s/m.test(body))
    issues.add("Check the missing numbered tutorial steps.");
  if (plan.layout.table && !/\|[ \t]*:?-{3,}:?[ \t]*\|/.test(body))
    issues.add("Check the missing comparison table.");
  return {
    markdown: parts.join("\n\n"),
    citations,
    faq,
    faqHeading: heading,
    warnings: [...issues],
  };
}
