import { normalizeKeyword, seedKey } from "./research-choices-math";

export type ResearchProfile = {
  name: string;
  url: string;
  domain: string;
  about: string;
  details: string;
  tagline?: string;
  capabilities?: string[];
  categories: string[];
  tags: string[];
  market: string;
  language: string;
  blockedTopics: string[];
};

export type SearchDay = {
  date: string;
  queries: { query: string; impressions: number; position: number }[];
};

export type ResearchHistory = {
  pages: { url: string; title: string | null; keywords: string[] }[];
  topics: { keyword: string | null; title: string | null }[];
  approved: string[];
  tracked: string[];
  rejected: { keyword: string; reason: string }[];
  search: SearchDay[];
};

function pathTopic(url: string) {
  const segment = url
    .split(/[?#]/, 1)[0]!
    .replace(/\/+$/, "")
    .split("/")
    .at(-1)!;
  let phrase: string;
  try {
    phrase = decodeURIComponent(segment);
  } catch {
    phrase = segment;
  }
  const slug = phrase
    .replace(/\.[0-9a-z]{2,5}$/i, "")
    .replace(/[_-]+/g, " ")
    .trim();
  const size = slug.split(/\s+/).length;
  return size >= 2 && size <= 6 ? slug : null;
}

export function existingTopics(history: ResearchHistory) {
  const keywords = new Set<string>();
  const texts: string[] = [];
  const add = (keyword: string | null) => {
    if (!keyword) return;
    keywords.add(normalizeKeyword(keyword));
    texts.push(keyword);
  };
  for (const row of history.topics) {
    add(row.keyword);
    if (row.title) texts.push(row.title);
  }
  for (const page of history.pages.slice(0, 400)) {
    const title = page.title?.trim();
    if (title && title.length > 3) texts.push(title);
    add(pathTopic(page.url));
    for (const heading of page.keywords.slice(0, 12)) {
      const text = heading.trim();
      if (text.length > 3 && text.length <= 120) texts.push(text);
    }
  }
  return { keywords, texts };
}

const questionStart: Record<string, RegExp> = {
  en: /^(?:how (?:do i|does|to)|what (?:are(?: the)?|is(?: the| an| a)?)|why (?:is|do))(?= |$)/i,
  de: /^(?:was (?:ist|sind)|wie|warum)(?= |$)/i,
  es: /^(?:qu[eé] es|qué son|c[oó]mo|por qué)(?= |$)/i,
  fr: /^(?:qu'est-ce qu'|(?:qu'est-ce que|c'est quoi|comment|pourquoi)(?= |$))/i,
  he: /^(?:מה (?:זה|זאת|הם)|מה[וי]|איך|למה)(?= |$)/,
  it: /^(?:cos'è|cosa (?:è|sono)|come)(?= |$)/i,
  nl: /^(?:wat (?:is|zijn)|hoe)(?= |$)/i,
  pt: /^(?:o que (?:é|são)|como)(?= |$)/i,
  ru: /^(?:что такое|как|почему)(?= |$)/i,
  zh: /^(?:为什么|什么是|怎么)(?= |$)/,
  ja: /^(?:なぜ|とは)(?= |$)/,
  th: /^(?:ทำไม|คืออะไร)(?= |$)/,
};

export function stripQuestionLead(query: string, language: string) {
  const code = language.toLowerCase().split(/[_-]/, 1)[0]!;
  let head = query
    .trim()
    .replace(/[?？]+$/u, "")
    .trim();
  for (let i = 0; i < 2; i++) {
    const match =
      head.match(questionStart.en!) ??
      (questionStart[code] && head.match(questionStart[code]));
    if (!match) break;
    head = head.slice(match[0].length).trim();
  }
  if (code === "th") return head.replace(/คืออะไร$/, "").trim();
  if (code === "ja") return head.replace(/とは$/, "").trim();
  return head;
}

function homeSubject(pages: ResearchHistory["pages"]) {
  const home = pages.find((page) =>
    URL.parse(page.url)?.pathname.match(/^\/*$/),
  );
  for (const heading of home?.keywords ?? []) {
    const subject = heading.split(/\s+[|·•–—-]\s+|[:：]/u, 1)[0]!.trim();
    const size = subject.split(/\s+/).length;
    if (subject.length >= 4 && size >= 2 && size <= 5) return subject;
  }
  return "";
}

function brandNames(profile: ResearchProfile) {
  return [profile.name, profile.domain.replace(/^www\./, "").split(".", 1)[0]!];
}

function words(entries: string[], minimum: number) {
  return new Set(
    entries
      .flatMap((text) => normalizeKeyword(text).split(" "))
      .filter((word) => word.length >= minimum),
  );
}

export function topicWords(profile: ResearchProfile) {
  return words(
    [...brandNames(profile), ...profile.categories, ...profile.tags],
    4,
  );
}

export function recentSearch(days: SearchDay[]) {
  const latest = [...days].sort((a, b) => b.date.localeCompare(a.date))[0];
  return [...(latest?.queries ?? [])].sort(
    (a, b) => b.impressions - a.impressions,
  );
}

export function seedsFor(
  profile: ResearchProfile,
  history: ResearchHistory,
  dead: Set<string>,
  young: boolean,
) {
  const names = brandNames(profile);
  const site = words(names, 3);
  const vocabulary = topicWords(profile);
  const useful = (phrase: string) => {
    const subject = normalizeKeyword(phrase);
    return subject.includes(" ") || site.has(subject);
  };
  const demand = recentSearch(history.search)
    .slice(0, 3)
    .map((row) => row.query)
    .filter((query) =>
      normalizeKeyword(query)
        .split(" ")
        .some((word) => vocabulary.has(word)),
    );
  const head = (text: string) =>
    stripQuestionLead(text, profile.language).split(/\s+/);
  const approved = history.approved
    .slice(0, 3)
    .map((query) => head(query).slice(0, 2).join(" "))
    .filter((query) => query.length >= 3);
  const tracked = new Map<string, string>();
  for (const query of history.tracked.slice(0, 24)) {
    const key = head(query)[0];
    if (key && !tracked.has(key)) tracked.set(key, query);
    if (tracked.size === 5) break;
  }
  const categories = profile.categories.filter(useful);
  const home = homeSubject(history.pages);
  const ordered = young
    ? [...demand, ...categories, ...approved, home]
    : [
        ...demand,
        ...tracked.values(),
        home,
        ...categories,
        ...approved,
        ...profile.tags.filter(useful),
      ];
  const unify = (word: string) => word.replaceAll(" ", "");
  const seen = new Set(
    names
      .map(seedKey)
      .filter((name) => name.length >= 3)
      .map(unify),
  );
  const seeds: string[] = [];
  let skippedDead = 0;
  for (const phrase of ordered) {
    const seed = seedKey(phrase);
    const variant = unify(seed);
    if (seed.length < 3 || seen.has(variant)) continue;
    seen.add(variant);
    if (seed.split(" ").length > 6) continue;
    if (dead.has(seed)) skippedDead++;
    else seeds.push(seed);
    if (seeds.length === 8) break;
  }
  return { seeds, skippedDead };
}

export function openCluster(recent: (string | null)[]) {
  const counts = new Map<string, number>();
  for (const cluster of recent.slice(0, 60)) {
    if (cluster) counts.set(cluster, (counts.get(cluster) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  return top && top[1] < 12 ? top[0] : null;
}
