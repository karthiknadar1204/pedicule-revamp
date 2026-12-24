import { searchDemand } from "./search-opportunities";
import {
  normalizeTopic,
  type CrawlPage,
  type Opportunity,
} from "@repo/contracts";

type Format = "self-promo" | "versus" | "glossary" | "listicle";
type History = { keyword: string; createdAt: Date };
const day = 86_400_000;
const promoted =
  /\b(?:alternatives?|competitors?|top \d+)\b|\b(?:best|top)\b.*\b(?:tools?|software|apps?|platforms?|plugins?|extensions?|saas|services)\b/;
const promotedHe =
  /(?:^| )(?:חלופות|חלופה|אלטרנטיבות|אלטרנטיבה|מתחרים)(?: |$)|(?:^| )ה?(?:כלים|תוכנות|תוכנה|אפליקציות|אפליקציה|מערכות|פלטפורמות)(?: .*)? ה?(?:טובים|טובות|מומלצים|מומלצות)(?: |$)/;
const glossary =
  /^(?:(?:what (?:is|are|does)|meaning of|definition of)\b|(?:מה (?:זה|זו|זאת|הם|הן|הוא|היא)|מהו|מהי|מהם|מהן|הגדרה של|הגדרת|פירוש|משמעות)(?: |$))/;
const list =
  /^(?:best|top)\b(?! (?:time|way|age|place|month|season|day|temperature|setting|size)s?\b)|\b\d+ (?:best|ways|tips|ideas|reasons|examples|mistakes)\b|\d+ (?:דרכים|טיפים|רעיונות|סיבות|דוגמאות|טעויות)(?: |$)|(?:^| )(?:הטובים|הטובות) ביותר(?: |$)/;

export function pageTypeOf(keyword: string): Format | null {
  const text = normalizeTopic(keyword);
  if (promoted.test(text) || promotedHe.test(text)) return "self-promo";
  if (/\b(?:vs|versus)\b|(?:^| )לעומת(?: |$)|^מה ההבדל בין(?: |$)/.test(text))
    return "versus";
  if (glossary.test(text)) return "glossary";
  return list.test(text) ? "listicle" : null;
}

export function formatCapacity(
  ageDays: number,
  history: History[],
  now: number,
) {
  const comparison = history.some(
    (row) =>
      now - row.createdAt.getTime() < 28 * day &&
      pageTypeOf(row.keyword) === "versus",
  );
  const lists = history.slice(0, 10).filter((row) => {
    const format = pageTypeOf(row.keyword);
    return format === "listicle" || format === "glossary";
  });
  return {
    versus: Number(ageDays >= 56 && !comparison),
    listLike: Math.max(0, 2 - lists.length),
  };
}

function tokens(text: string) {
  const terms =
    normalizeTopic(text).match(
      /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu,
    ) ?? [];
  return new Set(
    terms.map((t) => {
      const word = t.length > 3 && !t.endsWith("ss") ? t.replace(/s$/, "") : t;
      return word.replace(/isation$/, "ization").replace(/ised$/, "ized");
    }),
  );
}

function overlaps(words: Set<string>, prior: Set<string>) {
  if (!words.size || !prior.size) return false;
  let common = 0;
  for (const word of words) if (prior.has(word)) common++;
  return (
    (words.size >= 3 && common === words.size) ||
    common / (words.size + prior.size - common) >= 0.6
  );
}

export function coverageIndex(texts: string[]) {
  const existing = texts.map(tokens);
  return {
    add(text: string) {
      existing.push(tokens(text));
    },
    covers(text: string) {
      const query = tokens(text);
      return existing.some((words) => overlaps(query, words));
    },
  };
}

export function alreadyCovered(keyword: string, texts: string[]) {
  return coverageIndex(texts).covers(keyword);
}

export function pageSubjects(pages: CrawlPage[]) {
  return pages.flatMap((page) => {
    const path = URL.parse(page.url)?.pathname;
    let slug = path?.split("/").filter(Boolean).at(-1) ?? "";
    try {
      slug = decodeURIComponent(slug);
    } catch {
      slug = "";
    }
    const phrase = slug
      .replace(/\.[\da-z]+$/i, "")
      .replace(/[-_]+/g, " ")
      .trim();
    const length = phrase.split(/\s+/).length;
    return [
      ...(page.title ? [page.title] : []),
      ...page.headings
        .slice(0, 12)
        .filter((h) => h.trim().length > 3 && h.trim().length <= 120),
      ...(length >= 2 && length <= 6 ? [phrase] : []),
    ];
  });
}

function rankingWords(text: string) {
  const normalized = text.toLowerCase();
  if (
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(
      normalized,
    )
  )
    return new Set(
      Array.from(
        new Intl.Segmenter(undefined, { granularity: "word" }).segment(
          normalized,
        ),
      )
        .filter((s) => s.isWordLike)
        .map((s) => s.segment),
    );
  return new Set(
    normalized.match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu) ?? [],
  );
}

export function alreadyRanks(keyword: string, queries: Opportunity["search"]) {
  const terms = rankingWords(keyword);
  if (!terms.size) return false;
  return queries.some(({ query, position }) => {
    if (position === null || position > 20) return false;
    const words = rankingWords(query);
    let shared = 0;
    for (const word of terms) if (words.has(word)) shared++;
    return shared / (terms.size + words.size - shared) >= 0.8;
  });
}

export function researchValue({
  volume,
  difficulty,
}: {
  volume: number | null;
  difficulty: number | null;
}) {
  return (
    (volume ?? 0) * (1 - Math.min(100, Math.max(0, difficulty ?? 50)) / 100)
  );
}

export function demandScore(volume: number | null, difficulty: number | null) {
  return (volume ?? 0) / (1 + (difficulty ?? 50) / 20);
}

export function primaryTerm(topic: Opportunity) {
  return topic.keywords[0]?.keyword ?? topic.title;
}

export function clusterFocus(clusters: string[]) {
  const counts = new Map<string, number>();
  for (const key of clusters.slice(0, 60)) {
    const cluster = normalizeTopic(key);
    if (cluster) counts.set(cluster, (counts.get(cluster) ?? 0) + 1);
  }
  const [first] = [...counts].sort((a, b) => b[1] - a[1]);
  return first && first[1] < 12 ? first[0] : null;
}

const generic = new Set(
  "the a an and or for to of in on with how what why when is are do does can your you my vs guide best explained tips use uses using".split(
    " ",
  ),
);
function specific(keyword: string) {
  return new Set(
    normalizeTopic(keyword)
      .split(" ")
      .filter((term) => term.length >= 2 && !generic.has(term)),
  );
}

export function firstDistinct(
  candidates: string[],
  recent: string[],
  corpus: string[],
) {
  const frequency = new Map<string, number>();
  for (const keyword of corpus)
    for (const word of specific(keyword))
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
  const last = recent.map(specific);
  const index = candidates.findIndex((keyword) => {
    const words = specific(keyword);
    return !last.some((other) => {
      const overlap = [...words].filter((word) => other.has(word));
      if (corpus.length >= 5)
        return overlap.some(
          (w) => (frequency.get(w) ?? Infinity) <= corpus.length * 0.2,
        );
      return (
        overlap.length > 0 &&
        overlap.length / (words.size + other.size - overlap.length) >= 0.5
      );
    });
  });
  return Math.max(0, index);
}

type Assessment = Pick<
  NonNullable<Opportunity["assessment"]>,
  "fit" | "intent" | "evergreen" | "pitch"
>;
export function passesJudge({ fit, intent, evergreen, pitch }: Assessment) {
  return (
    fit >= 0.7 &&
    evergreen >= 0.5 &&
    pitch < 0.5 &&
    (intent === "commercial" || intent === "informational")
  );
}

export type Thresholds = { maxDifficulty: number; minVolume: number };
export function demandSource(topic: Opportunity, limits: Thresholds) {
  const first = topic.keywords[0];
  if (topic.assessment && !passesJudge(topic.assessment)) return null;
  if (
    !topic.assessment &&
    first?.intent &&
    !["commercial", "informational"].includes(first.intent)
  )
    return null;
  if (
    first &&
    first.volume !== null &&
    first.volume >= limits.minVolume &&
    first.difficulty !== null &&
    first.difficulty <= limits.maxDifficulty
  )
    return "measured";
  if (searchDemand(topic.search).length) return "search";
  if (
    topic.action !== "create" &&
    topic.questions.some(
      (q) => q.misses >= 2 || q.lostCitations > 0 || q.recommended.length,
    )
  )
    return "questions";
  return null;
}
