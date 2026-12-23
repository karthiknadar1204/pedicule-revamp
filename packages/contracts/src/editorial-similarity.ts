import { topicTerms } from "./editorial-terms";
import type { ArticleBody } from "./writing";

export function words(text: string) {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

export function prose(article: ArticleBody) {
  return [
    article.introduction,
    ...article.sections.flatMap((s) => s.paragraphs),
  ].join(" ");
}

function similarity(left: string[], right: string[]) {
  const a = new Set(left);
  const b = new Set(right);
  const common = [...a].filter((term) => b.has(term)).length;
  return common / (a.size + b.size - common || 1);
}

function* phrases(tokens: string[], length: number) {
  for (let i = 0; i + length <= tokens.length; i++)
    yield tokens.slice(i, i + length).join(" ");
}

export function compareDraft(article: ArticleBody) {
  const opening = new Set(phrases(words(article.introduction), 6));
  const body = new Set(phrases(words(prose(article)), 8));
  const title = topicTerms(article.title);
  const normalize = (heading: string) => topicTerms(heading).join(" ");
  const headings = article.sections.map((s) => normalize(s.heading));

  function copies(text: string) {
    const repeated = new Set<string>();
    let run = 0;
    for (const phrase of phrases(words(text), 8)) {
      if (!body.has(phrase)) {
        run = 0;
        continue;
      }
      repeated.add(phrase);
      run++;
      if (run + 7 >= 25 || repeated.size > body.size * 0.08) return true;
    }
    return false;
  }

  function sameTitle(other: string) {
    return similarity(title, topicTerms(other)) >= 0.8;
  }

  function sameStructure(intro: string, sections: string[]) {
    for (const phrase of phrases(words(intro), 6))
      if (opening.has(phrase)) return true;
    return similarity(headings, sections.map(normalize)) > 0.6;
  }
  return { copies, sameTitle, sameStructure };
}
