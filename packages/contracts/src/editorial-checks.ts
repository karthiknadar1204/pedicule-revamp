import { articleChecks } from "./article-plan";
import { inspectClaims } from "./editorial-claims";
import { compareDraft, prose, words } from "./editorial-similarity";
import { topicTerms } from "./editorial-terms";
import { sourceDomain } from "./source-report";
import { normalizeWebsite } from "./sites";
import { articleBody, type ArticleBody, type WritingTask } from "./writing";

type Input = {
  task: WritingTask;
  article: ArticleBody;
  others: ArticleBody[];
  pages: { url: string; title: string; text: string }[];
  canonical: string;
  invalidUrls: string[];
  semantic?: boolean;
};

function matches(text: string, target: string) {
  const terms = new Set(topicTerms(target));
  const actual = new Set(topicTerms(text));
  return (
    terms.size > 0 &&
    [...terms].filter((t) => actual.has(t)).length >= Math.min(2, terms.size)
  );
}

function sitePage(url: string, domain: string | null) {
  const target = normalizeWebsite(url);
  if (
    !domain ||
    !url.startsWith("https://") ||
    !target ||
    sourceDomain(target.hostname) !== sourceDomain(domain)
  )
    return null;
  return target.pathname.replace(/\/+$/, "") || "/";
}

function contentChecks(
  { task, article, canonical, pages, others, semantic }: Input,
  problems: Set<string>,
) {
  const { brief, plan } = task;
  const { title, description, slug, introduction, sections } = article;
  const body = prose(article);
  const fields = [
    title,
    description,
    introduction,
    ...sections.flatMap((s) => [s.heading, ...s.paragraphs]),
  ];
  if (
    fields.some((field) =>
      /^(?:import|export)\b|^\s*(?:#|---|~~~)|[<>{}\x60[\]\\\p{Cf}\p{Zl}\p{Zp}]|(?:javascript|vbscript|data):/u.test(
        field.normalize("NFKC").trim(),
      ),
    )
  )
    problems.add(
      "Remove code, MDX or inline links. Use only the provided text and link fields.",
    );
  if (
    [title, description, ...sections.map((s) => s.heading)].some((text) =>
      text.includes("*"),
    ) ||
    [introduction, ...sections.flatMap((s) => s.paragraphs)].some((text) =>
      text.replace(/(\*{1,2})[^*]+\1/g, "").includes("*"),
    )
  )
    problems.add("Use matching bold or italic markers in body text only.");
  if (
    title === description ||
    title.length > 90 ||
    description.length > 180 ||
    (!semantic && (!matches(body, title) || !matches(body, description)))
  )
    problems.add(
      "Make the title and search description concise, distinct and specific to this article.",
    );
  if (!semantic) {
    if (
      !matches([title, introduction].join(" "), brief.topic.title) ||
      !matches(body, brief.topic.title) ||
      (brief.topic.questions.length &&
        !matches(
          [introduction, ...sections[0]!.paragraphs].join(" "),
          plan.intent,
        ))
    )
      problems.add(
        "Answer the brief’s question in the opening and keep the article on topic.",
      );
    if (
      !/\b(?:compare|check|confirm|verify|review|inspect|measure|test|look for|make sure|choose|decide)\b/i.test(
        body,
      ) ||
      !/\b(?:if|when|example|instead|suppose|imagine|before|after|unless|otherwise|avoid)\b/i.test(
        body,
      )
    )
      problems.add(
        "Show a concrete example or decision and how to check the result.",
      );
  }
  const { copies, sameStructure, sameTitle } = compareDraft(article);
  if (
    others.some(
      (a) =>
        a.slug === slug ||
        sameTitle(a.title) ||
        copies(prose(a)) ||
        sameStructure(
          a.introduction,
          a.sections.map((s) => s.heading),
        ),
    )
  )
    problems.add(
      "This draft repeats another article’s address, title, structure or wording.",
    );
  if (
    brief.recentGuides.some(
      (g) => sameTitle(g.title) || sameStructure(g.opening, g.headings),
    )
  )
    problems.add(
      "Rewrite the title, opening or headings repeated from a recent guide.",
    );
  const path = sitePage(canonical, brief.context.domain);
  if (
    pages.some((p) => {
      const page = sitePage(p.url, brief.context.domain);
      if (!page) return false;
      return page === path
        ? brief.topic.action === "create"
        : sameTitle(p.title);
    })
  )
    problems.add("A website page already uses this title or address.");
  if (
    pages.some((p) => copies(p.text)) ||
    brief.research?.facts.some((f) => copies(f.quote))
  )
    problems.add("Rewrite the passages copied from a source or existing page.");
  const normalized = words(fields.join(" ")).join(" ");
  if (
    brief.research?.issues.some(
      (issue) =>
        issue.kind !== "irrelevant" &&
        issue.quote &&
        normalized.includes(words(issue.quote).join(" ")),
    )
  )
    problems.add("Remove claims rejected during research.");
}

function review(input: Input) {
  const { task, article, canonical, invalidUrls } = input;
  const { brief, company } = task;
  const { research, context } = brief;
  const issues = new Set(articleChecks(brief, article));
  const next = structuredClone(article);
  if (
    !research ||
    research.status !== "ready" ||
    research.reasons.length ||
    Date.parse(research.expiresAt) <= Date.now()
  ) {
    issues.add("Refresh the research before checking this draft.");
    return { issues, next };
  }
  const failed = new Set(invalidUrls);
  const path = sitePage(canonical, context.domain);
  const creating = brief.topic.action === "create";
  if (
    !path ||
    normalizeWebsite(canonical)?.href !== canonical ||
    failed.has(canonical) ||
    (creating
      ? !canonical.replace(/\/$/, "").endsWith("/" + article.slug)
      : canonical !== brief.destination)
  )
    issues.add(
      "Check the canonical address against the selected website and destination.",
    );
  contentChecks(input, issues);

  const owned = new Set(
    research.sources
      .filter(
        (s) =>
          s.kind === "owned" &&
          sitePage(s.url, context.domain) &&
          sitePage(s.finalUrl ?? s.url, context.domain),
      )
      .map((s) => s.url),
  );
  const facts = research.facts.map((f) => {
    const source = research.sources.find((s) => s.url === f.url);
    const url = source?.finalUrl ?? f.url;
    if (
      !source ||
      source.error ||
      failed.has(url) ||
      failed.has(f.url) ||
      !/^https?:\/\//i.test(f.url) ||
      !normalizeWebsite(f.url) ||
      !/^https?:\/\//i.test(url) ||
      !normalizeWebsite(url) ||
      (source.kind === "owned" && !owned.has(f.url))
    )
      return null;
    return f;
  });
  const checks = (ids: number[]) =>
    inspectClaims(
      company,
      owned,
      ids.flatMap((id) => facts[id - 1] ?? []),
    );
  if (input.semantic) {
    for (const [i, section] of article.sections.entries()) {
      if (section.factIds.some((id) => !facts[id - 1]))
        issues.add("Section " + (i + 1) + " has a missing or invalid source.");
      for (const id of section.linkIds) {
        const url = brief.internalLinks[id - 1]?.url;
        const destination = url && sitePage(url, context.domain);
        if (!url || !destination || failed.has(url) || destination === path)
          issues.add(
            "Section " +
              (i + 1) +
              " contains a broken or self-referencing link.",
          );
      }
    }
    return { issues, next };
  }
  const opening = checks(article.sections.flatMap((s) => s.factIds));
  const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
  const seen = new Set<string>();
  const previous = new Set<string>();
  function revise(
    location: string,
    text: string,
    inspect: ReturnType<typeof inspectClaims>,
    editable: boolean,
  ) {
    const key = words(text).join(" ");
    if (editable && seen.has(key)) {
      issues.add(location + " repeats an earlier paragraph.");
      return "";
    }
    if (editable) seen.add(key);
    let result = "";
    for (const { segment } of sentences.segment(text)) {
      const tokens = words(segment);
      if (editable && tokens.length >= 8) {
        const statement = tokens.join(" ");
        if (previous.has(statement)) {
          issues.add(location + " repeats an earlier sentence.");
          continue;
        }
        previous.add(statement);
      }
      const issue = inspect(segment);
      if (issue) issues.add(location + " · " + issue);
      if (!issue || !editable) result += segment;
    }
    return result.trim();
  }
  revise("Title", article.title, opening, false);
  revise("Description", article.description, opening, false);
  next.introduction = revise(
    "Introduction",
    article.introduction,
    opening,
    true,
  );
  for (const [i, s] of next.sections.entries()) {
    const label = "Section " + (i + 1);
    s.factIds = s.factIds.filter((id) => {
      if (facts[id - 1]) return true;
      issues.add(label + " · Check unavailable source " + id + ".");
      return false;
    });
    s.linkIds = s.linkIds.filter((id) => {
      const url = brief.internalLinks[id - 1]?.url;
      const page = url && sitePage(url, context.domain);
      if (url && page && !failed.has(url) && page !== path) return true;
      issues.add(
        label + " · Check broken or invalid internal link " + id + ".",
      );
      return false;
    });
    const inspect = checks(s.factIds);
    const evidence = s.factIds.map((id) => facts[id - 1]!.quote).join(" ");
    if (!matches(s.paragraphs.join(" "), evidence))
      issues.add(label + " · Cite facts that support this section.");
    revise(label + " heading", s.heading, inspect, false);
    s.paragraphs = s.paragraphs
      .map((p, j) => revise(label + ", paragraph " + (j + 1), p, inspect, true))
      .filter(Boolean);
  }
  return { issues, next };
}

export function verifyArticle(input: Input) {
  let article = input.article;
  const passes: string[][] = [];
  if (!articleBody.safeParse(article).success)
    return {
      article,
      passes: [["Fix the article structure and remove unsafe markup or code."]],
    };
  for (let attempt = 0; attempt <= 2; attempt++) {
    const { issues, next } = review({ ...input, article });
    passes.push([...issues]);
    if (
      !issues.size ||
      attempt === 2 ||
      JSON.stringify(article) === JSON.stringify(next) ||
      !articleBody.safeParse(next).success ||
      prose(next).length < prose(input.article).length * 0.8
    )
      break;
    article = next;
  }
  return { article, passes };
}
