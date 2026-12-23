import { createHash } from "node:crypto";
import {
  canonicalPage,
  type KeywordResearch,
  type OpportunityQuestion,
} from "@repo/contracts";

type Keyword = KeywordResearch["keywords"][number];
type Topic = {
  id: string;
  title: string;
  questions: OpportunityQuestion[];
  keywords: Keyword[];
};

const stop = new Set(
  "a about an and are as at be best better by can choice could create creating did do does for from get good have help how i in into is it look make me my of on online or powered should that the their this to tools tool top turn using what when where which who why will with without you your".split(
    " ",
  ),
);

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function topicTerms(text: string) {
  return normalize(
    text.replace(/(?:https?:\/\/)?\b[\w-]+(?:\.[\w-]+)+\S*/g, " "),
  )
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length > 1 && !stop.has(term))
    .map((term) =>
      term
        .replace(/^([a-z]{3,}[^s])s$/, "$1")
        .replace(/^(?:editing|editor)$/, "edit")
        .replace(/^(?:removal|remover|removing)$/, "remove")
        .replace(/^image$/, "photo")
        .replace(/^(?:tutorial|walkthrough)$/, "guide")
        .replace(/^bulk$/, "batch"),
    );
}

function fingerprint(text: string) {
  const words = topicTerms(text);
  const pairs = words.slice(1).map((word, i) => words[i] + " " + word);
  return { words: new Set(words), terms: new Set([...words, ...pairs]) };
}
type Terms = ReturnType<typeof fingerprint>;
type Prompt = Terms & { topic: Set<string>; q: OpportunityQuestion };

function shared(a: Set<string>, b: Set<string>) {
  return [...a].filter((term) => b.has(term));
}

function sameNeed(a: Prompt, b: Prompt) {
  if (normalize(a.q.text) === normalize(b.q.text)) return true;
  const count = shared(a.terms, b.terms).length;
  const union = a.terms.size + b.terms.size - count;
  if (!count) return false;
  if (count === union) return true;
  if (count < 2 || count / union < 0.25) return false;
  return shared(a.words, b.words).some(
    (term) => !a.topic.has(term) && !b.topic.has(term),
  );
}

function sameSearch(
  a: Terms & { pages: Set<string> },
  b: Terms & { pages: Set<string> },
) {
  if (
    a.words.size &&
    a.words.size === b.words.size &&
    shared(a.words, b.words).length === a.words.size
  )
    return true;
  const overlap = shared(a.pages, b.pages).length;
  return (
    overlap >= 3 ||
    (overlap >= 2 && overlap * 2 >= Math.min(a.pages.size, b.pages.size))
  );
}

function partition<T>(items: T[], similar: (a: T, b: T) => boolean) {
  const groups: T[][] = [];
  for (const item of items) {
    const group = groups.find((group) =>
      group.every((existing) => similar(item, existing)),
    );
    if (group) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

function match(keyword: Terms, question: Terms) {
  if (
    keyword.words.size < 2 ||
    shared(keyword.words, question.words).length !== keyword.words.size
  )
    return 0;
  return (
    shared(keyword.terms, question.terms).length /
    Math.sqrt(question.terms.size)
  );
}

function questionMatch(keyword: Terms, prompt: Prompt) {
  const exactTopic =
    keyword.words.size === prompt.topic.size &&
    shared(keyword.words, prompt.topic).length === prompt.topic.size;
  const specific = [...keyword.words].some(
    (t) => t.length >= 3 && !prompt.topic.has(t),
  );
  return exactTopic || specific ? match(keyword, prompt) : 0;
}

function label(questions: OpportunityQuestion[], keywords: Keyword[]) {
  const phrases = questions.flatMap((q) =>
    q.text
      .split(
        /\s*(?:[|,;:!?&—–]|\b(?:what|how|can|which|a|an|for|and|to|in|at|my|into|the|or|help|make|create|creating|look|add|turn|is|are|with|without)\b)\s*/i,
      )
      .map((phrase) => phrase.trim().replace(/^(?:plain|simple) /i, ""))
      .filter(
        (phrase) => topicTerms(phrase).length >= 2 && phrase.length <= 64,
      ),
  );
  const labels = [
    ...phrases,
    ...keywords.map((k) => k.keyword.trim().replace(/\s+/g, " ")),
  ];
  const prompts = (
    questions.length ? questions.map((q) => q.text) : labels
  ).map(fingerprint);
  const generic = new Set(questions.flatMap((q) => topicTerms(q.topic)));
  const ranked = labels.map((text) => {
    const phrase = fingerprint(text);
    const specific = [...phrase.words].some(
      (t) => t.length >= 4 && !generic.has(t),
    );
    const score = prompts.reduce((n, q) => n + match(phrase, q), 0);
    return { text, score: questions.length && specific ? score * 1.25 : score };
  });
  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      a.text.length - b.text.length ||
      a.text.localeCompare(b.text),
  );
  const title = ranked[0]?.text || questions[0]!.text;
  return (title[0]!.toUpperCase() + title.slice(1)).replace(/\bai\b/gi, "AI");
}

export function clusterTopics(
  questions: OpportunityQuestion[],
  keywords: Keyword[],
): Topic[] {
  const prompts = [
    ...new Map(
      questions.filter((q) => q.text.trim()).map((q) => [q.id, q]),
    ).values(),
  ]
    .sort(
      (a, b) =>
        normalize(a.text).localeCompare(normalize(b.text)) ||
        a.id.localeCompare(b.id),
    )
    .map((q) => ({
      ...fingerprint(q.text),
      topic: new Set(topicTerms(q.topic)),
      q,
    }));
  const unique = new Map<string, Keyword>();
  for (const row of [...keywords].sort((a, b) =>
    a.keyword.localeCompare(b.keyword),
  )) {
    const key = normalize(row.keyword);
    if (key && !unique.has(key)) unique.set(key, row);
  }
  const searches = [...unique.values()].map((k) => ({
    ...fingerprint(k.keyword),
    k,
    pages: new Set(
      k.results.flatMap((result) => canonicalPage(result.url) ?? []),
    ),
  }));
  const groups = partition(prompts, sameNeed).map((members) => ({
    members,
    keywords: [] as Keyword[],
  }));
  for (const batch of partition(searches, sameSearch)) {
    let winner: Keyword[] | undefined;
    let best = 0;
    for (const group of groups) {
      const score = batch.reduce(
        (sum, k) =>
          sum +
          group.members.reduce((total, q) => total + questionMatch(k, q), 0),
        0,
      );
      if (score > best) {
        winner = group.keywords;
        best = score;
      }
    }
    const rows = batch.map((item) => item.k);
    if (winner) winner.push(...rows);
    else groups.push({ members: [], keywords: rows });
  }
  return groups.map(({ members, keywords }) => {
    const questions = members.map((item) => item.q);
    const anchor = questions.length
      ? "question:" + normalize(questions[0]!.text)
      : "keyword:" + normalize(keywords[0]!.keyword);
    const id = createHash("sha256").update(anchor).digest("hex").slice(0, 24);
    return { id, title: label(questions, keywords), questions, keywords };
  });
}
