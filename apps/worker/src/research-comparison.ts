import { createHash } from "node:crypto";
import type {
  ArticleStrategy,
  ContentBrief,
  ResearchDetails,
} from "@repo/contracts";
import type { ResearchJob } from "@repo/db";

const ignoredHeadings = new Set(
  "the and for with that this your you are how what why when can does did will from into about best top guide tips faq faqs conclusion introduction overview summary final thoughts".split(
    " ",
  ),
);
const stop = new Set(
  "a an the and or but of in on at to for with by from as is are was were be been being it its this that these those you your we our they their he she his her them i my me us not no do does did can could will would should may might must have has had if than then so such up down out about into over under again further just also how what when where why which who whom".split(
    " ",
  ),
);

export function terms(text: string, language: string | undefined) {
  const lower = text.toLowerCase();
  if (language && /^(zh|ja|th|km|lo|my)(-|$)/i.test(language)) {
    const segments = new Intl.Segmenter(language, {
      granularity: "word",
    }).segment(lower);
    return Array.from(segments).flatMap((s) =>
      s.isWordLike ? [s.segment] : [],
    );
  }
  return lower.match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu) ?? [];
}

export function overlap(a: string[], b: string[]) {
  const first = new Set(a),
    second = new Set(b);
  if (!first.size || !second.size) return 0;
  let common = 0;
  for (const word of first) if (second.has(word)) common++;
  return common / (first.size + second.size - common);
}

export function sharedTopics(
  { coverage, language }: Pick<ResearchDetails, "coverage" | "language">,
  keyword: string,
) {
  const skip = new Set([...ignoredHeadings, ...terms(keyword, language)]);
  const topics = new Map<string, { title: string; pages: Set<string> }>();
  for (const { url, headings } of coverage) {
    for (const text of headings) {
      const key = terms(text, language)
        .filter((word) => word.length > 2 && !skip.has(word))
        .sort()
        .join(" ");
      if (key.length < 4) continue;
      const topic = topics.get(key) ?? {
        title: text.trim().slice(0, 80),
        pages: new Set<string>(),
      };
      topic.pages.add(url);
      topics.set(key, topic);
    }
  }
  const floor = coverage.length >= 3 ? 2 : 1;
  return [...topics.values()]
    .filter((t) => t.pages.size >= floor)
    .sort((a, b) => b.pages.size - a.pages.size)
    .slice(0, 40)
    .map((t) => t.title);
}

export type Corpus = Pick<ResearchJob, "lease" | "context">;

function words(text: string) {
  return text.toLowerCase().match(/[\p{L}\p{M}\p{N}']+/gu) ?? [];
}
function skeleton(headings: string[], keyword: string) {
  const ignored = new Set(words(keyword));
  return headings
    .map((h) =>
      words(h)
        .filter((w) => !ignored.has(w))
        .join(" "),
    )
    .filter(Boolean);
}
function openings(text: string) {
  const first = words(text).slice(0, 12);
  return first.slice(5).map((_, i) => first.slice(i, i + 6).join(" "));
}
function significant(text: string, language: string | undefined) {
  return terms(text, language).filter((t) => t.length > 1 && !stop.has(t));
}
function hasPhrase(
  title: string,
  keyword: string,
  language: string | undefined,
) {
  const tokens = terms(title, language);
  const [first, ...rest] = terms(keyword, language);
  return tokens.some((word, i) => {
    if (word !== first) return false;
    let at = i;
    for (const part of rest) {
      const next = tokens.indexOf(part, at + 1);
      if (next < 0 || next > at + 3) return false;
      at = next;
    }
    return true;
  });
}
function trimWords(text: string, max: number) {
  const t = text.trim();
  if (t.length <= max) return t;
  const end = t.slice(0, max + 1).lastIndexOf(" ");
  return t.slice(0, end > 0 ? end : max).replace(/[\s,:;|·–-]+$/u, "");
}
function slugify(text: string) {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80)
    .replace(/^-+|-+$/g, "");
}

function history(brief: ContentBrief, corpus: Corpus | undefined) {
  return [
    ...(corpus?.context?.guides ?? []),
    ...brief.recentGuides.map((g) => ({
      ...g,
      keyword: "",
      slug: new URL(g.url).pathname.split("/").filter(Boolean).at(-1),
    })),
  ];
}

export function repairMetadata(
  plan: ArticleStrategy,
  brief: ContentBrief,
  corpus: Corpus | undefined,
  year: number,
) {
  const keyword = brief.topic.keywords[0]?.keyword ?? brief.topic.title;
  const language = corpus?.context?.language;
  const repairs: string[] = [];
  const title = plan.title;
  if (brief.topic.action === "create" && !hasPhrase(title, keyword, language)) {
    const lead = keyword.charAt(0).toLocaleUpperCase() + keyword.slice(1);
    plan.title = lead + " — " + plan.title;
    repairs.push("Added the target phrase to the title.");
  }
  const shorter = trimWords(plan.title, 62);
  if (shorter !== plan.title) repairs.push("Shortened the title.");
  plan.title = shorter;
  const description = trimWords(plan.description, 158);
  if (description !== plan.description)
    repairs.push("Shortened the search description.");
  plan.description = description;
  const original = plan.slug;
  plan.slug = slugify(plan.slug || plan.title);
  const parts = plan.slug.split("-");
  if (
    !plan.slug ||
    (parts.length >= 3 &&
      parts.filter((t) => stop.has(t)).length >= parts.length / 2)
  )
    plan.slug = slugify(keyword) || plan.slug;
  if (
    brief.topic.action === "create" &&
    history(brief, corpus).some((g) => g.slug === plan.slug)
  )
    plan.slug += "-" + year;
  if (original !== plan.slug) repairs.push("Adjusted the URL slug.");
  return repairs;
}

export function distinctOutline(
  plan: ArticleStrategy,
  brief: ContentBrief,
  corpus: Corpus | undefined,
) {
  const keyword = brief.topic.keywords[0]?.keyword ?? brief.topic.title;
  const language = corpus?.context?.language;
  const problems = new Set<string>();
  const article = brief.topic.action === "create";
  if (article && !hasPhrase(plan.title, keyword, language))
    problems.add("Keep the target keyword in the title.");
  const title = significant(plan.title, language);
  const headings = plan.sections.map((s) => s.heading);
  const shape = skeleton(headings, keyword);
  const opening = new Set(openings(plan.contribution));
  for (const guide of history(brief, corpus)) {
    const existing = significant(guide.title, language);
    if (
      article &&
      (guide.slug === plan.slug ||
        guide.title.trim().toLowerCase() === plan.title.trim().toLowerCase() ||
        (new Set(title).size >= 3 &&
          new Set(existing).size >= 3 &&
          overlap(title, existing) >= 0.6))
    )
      problems.add("Choose a title and URL distinct from the recent guides.");
    if (
      overlap(shape, skeleton(guide.headings, guide.keyword)) > 0.6 ||
      overlap(
        headings.map((h) => words(h).join(" ")),
        guide.headings.map((h) => words(h).join(" ")),
      ) > 0.6
    )
      problems.add(
        "Use a different section structure from the site's recent guides.",
      );
    if (openings(guide.opening).some((s) => opening.has(s)))
      problems.add("Do not repeat the opening of a recent guide.");
  }
  if (corpus?.context?.comparisons.length) {
    const hash = (value: string) =>
      createHash("sha256")
        .update(corpus.lease + value)
        .digest("hex");
    const title = words(plan.title).map(hash);
    const headings = shape.map(hash);
    for (const prior of corpus.context.comparisons) {
      if (overlap(title, prior.title) >= 0.8)
        problems.add("Use a distinct title for this keyword and market.");
      if (overlap(headings, prior.headings) > 0.6)
        problems.add(
          "Choose an original structure for this keyword and market.",
        );
    }
  }
  return [...problems];
}
