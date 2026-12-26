import type { ArticleDetail, SetupPreferences } from "@repo/contracts";
import { words } from "./article-evidence-sources";
import { inlineCode, inlineLink, proseLines } from "./editorial-check-numbers";

function plain(text: string) {
  return text
    .replace(inlineLink, "$1")
    .replace(/\[S?\d+\]/g, "")
    .replace(/[*`~]/g, "")
    .replace(/\s+/gu, " ")
    .trim();
}
function excerpt(lines: string[], description: string, language: string) {
  let text = description.trim();
  if (!text) {
    const sentence = new Intl.Segmenter(language, { granularity: "sentence" });
    for (const line of lines) {
      if (
        /^\s*(?:#|>|[-*+]\s|\d+[.)]\s|[-_* ]+$)/u.test(line) ||
        line.includes("|")
      )
        continue;
      const prose = plain(line);
      if (!prose) continue;
      text =
        sentence
          .segment(prose)
          [Symbol.iterator]()
          .next()
          .value?.segment.trim() ?? "";
      if (text) break;
    }
  }
  const chars = Array.from(text);
  if (chars.length <= 155) return text;
  const cut = chars.slice(0, 152).join("");
  const end = /\s+\S*$/u.exec(cut)?.index;
  return cut.slice(0, end || cut.length).trimEnd() + "...";
}

export function articlePreview(
  data: Pick<
    ArticleDetail,
    "plan" | "draft" | "evidence" | "target" | "editorial" | "createdAt"
  >,
  prefs: Pick<SetupPreferences, "author" | "language">,
): ArticleDetail["preview"] {
  const { plan, draft, evidence, editorial } = data;
  if (!plan || !draft || !evidence) return null;
  const { site } = evidence;
  const url =
    data.target ||
    plan.targetUrl ||
    site.url.replace(/\/+$/, "") + "/" + plan.slug;
  const revisions = editorial?.revisions ?? [];
  const published = revisions[0]?.at ?? data.createdAt;
  const modified =
    [...revisions].reverse().find((r) => r.origin !== "verify")?.at ??
    published;
  const { lines } = proseLines(draft.markdown);
  const description = excerpt(lines, plan.description, prefs.language);
  const count = words(
    lines
      .join("\n")
      .replace(inlineCode, " ")
      .replace(inlineLink, "$1")
      .replace(/https?:\/\/\S+/gu, " "),
    prefs.language,
  ).length;
  const publisher = { "@type": "Organization", name: site.name, url: site.url };
  const author = prefs.author
    ? { "@type": "Person", ...prefs.author }
    : publisher;
  const article = {
    "@type": "Article",
    headline: plan.title,
    description,
    datePublished: published,
    dateModified: modified,
    author,
    publisher,
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
  };
  const mainEntity = draft.faq.flatMap(({ question, answer }) => {
    const name = plain(question),
      text = plain(answer);
    return name && text
      ? [
          {
            "@type": "Question",
            name,
            acceptedAnswer: { "@type": "Answer", text },
          },
        ]
      : [];
  });
  return {
    url,
    author,
    excerpt: description,
    words: count,
    minutes: Math.max(1, Math.round(count / 200)),
    published,
    modified,
    schema: {
      "@context": "https://schema.org",
      ...(mainEntity.length
        ? { "@graph": [article, { "@type": "FAQPage", mainEntity }] }
        : article),
    },
  };
}
