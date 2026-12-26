import type { ModelTask, JudgmentAnswers } from "@repo/contracts";
import { day } from "./keyword-rules";
import {
  ideasNeeded,
  matchesBlockedTopic,
  normalizeKeyword,
} from "./research-choices-math";
import type {
  ResearchHistory,
  ResearchProfile,
} from "./research-choices-history";
import type { Idea } from "./content-schema";

type Rankable = Pick<
  Idea,
  "volume" | "difficulty" | "source" | "position" | "createdAt"
>;
export function demandScore(row: Pick<Idea, "volume" | "difficulty">) {
  const kd = Math.min(100, Math.max(0, row.difficulty ?? 50));
  return Math.max(0, row.volume ?? 0) / (1 + kd / 20);
}
export function compareIdeas(a: Rankable, b: Rankable) {
  if (a.position !== b.position)
    return (a.position ?? Infinity) - (b.position ?? Infinity);
  const byOwner = Number(b.source === "owner") - Number(a.source === "owner");
  if (byOwner) return byOwner;
  const byDemand = a.source === "owner" ? 0 : demandScore(b) - demandScore(a);
  return byDemand || +a.createdAt - +b.createdAt;
}
export function reserveFor(rows: Idea[], rate: number) {
  const approved = rows.filter(
    (i) => i.status === "approved" || i.status === "scheduled",
  ).length;
  return rows
    .filter(
      (i) =>
        i.status === "pending" &&
        (i.source === "discovery" || i.source === "search"),
    )
    .sort(
      (a, b) =>
        +a.createdAt - +b.createdAt ||
        (a.rank ?? Infinity) - (b.rank ?? Infinity),
    )
    .slice(0, Math.min(100, ideasNeeded(approved, rate)));
}

const common = new Set(
  "a an and are best can do does explained for guide how in is my of on or the tips to use uses using vs what when why with you your".split(
    " ",
  ),
);
function parts(keyword: string) {
  return new Set(
    normalizeKeyword(keyword)
      .split(" ")
      .filter((w) => w.length >= 2 && !common.has(w)),
  );
}
export function spacedIdea(queue: Idea[], rows: Idea[], now: Date) {
  if (queue.length < 2) return queue[0];
  const recent = rows
    .filter((i) => i.startedAt && +i.startedAt >= +now - 21 * day)
    .slice(0, 50);
  if (!recent.length) return queue[0];
  const corpus = rows
    .filter(
      (i) =>
        i.status !== "rejected" &&
        i.status !== "failed" &&
        i.status !== "checking",
    )
    .slice(0, 80);
  const frequency = new Map<string, number>();
  for (const item of corpus)
    for (const word of parts(item.keyword))
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
  const familiar = new Set(recent.flatMap((i) => [...parts(i.keyword)]));
  return (
    queue.find((item) => {
      const tokens = parts(item.keyword);
      if (corpus.length >= 5)
        return ![...tokens].some(
          (t) =>
            familiar.has(t) &&
            (frequency.get(t) ?? 0) > 0 &&
            frequency.get(t)! <= corpus.length / 5,
        );
      return recent.every((i) => intersection(tokens, parts(i.keyword)) < 0.5);
    }) ?? queue[0]
  );
}

function tokens(text: string, language: string) {
  const base = language.split(/[-_]/)[0]!.toLowerCase();
  const s = text.toLowerCase();
  if (["th", "ja", "zh", "km", "lo", "my"].includes(base)) {
    const words = new Intl.Segmenter(base, { granularity: "word" }).segment(s);
    return new Set(
      [...words].filter((w) => w.isWordLike).map((w) => w.segment),
    );
  }
  return new Set(s.match(/[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*/gu));
}
function intersection(a: Set<string>, b: Set<string>) {
  let n = 0;
  for (const word of a) if (b.has(word)) n++;
  return n ? n / (a.size + b.size - n) : 0;
}
export const overlap = (a: string, b: string, language: string) =>
  intersection(tokens(a, language), tokens(b, language));
export function nearTitles(
  keyword: string,
  language: string,
  titles: string[],
) {
  return titles
    .map((title) => ({ title, score: overlap(keyword, title, language) }))
    .filter((t) => t.score > 0.15)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((t) => t.title);
}
export function preflight(
  idea: Idea,
  profile: ResearchProfile,
  history: ResearchHistory,
) {
  const keyword = idea.keyword;
  const blocked = matchesBlockedTopic(keyword, profile.blockedTopics);
  if (blocked) return "Excluded topic: " + blocked;
  const slug = (s: string) =>
    normalizeKeyword(s)
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "");
  const paths = new Set([slug(keyword), slug(idea.title)].filter(Boolean));
  for (const page of history.pages) {
    const path = URL.parse(page.url)
      ?.pathname.split("/")
      .filter(Boolean)
      .at(-1);
    if (
      (page.title && paths.has(slug(page.title))) ||
      (path && paths.has(slug(decode(path))))
    )
      return "An existing page covers this address or title: " + page.url;
  }
  const words = tokens(keyword, profile.language);
  const matches = history.search[0]?.queries
    .filter((q) =>
      [...tokens(q.query, profile.language)].some(
        (t) => t.length > 2 && words.has(t),
      ),
    )
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 20);
  const ranking = matches?.find(
    (q) =>
      q.position > 0 &&
      q.position <= 20 &&
      overlap(q.query, keyword, profile.language) >= 0.8,
  );
  if (ranking)
    return (
      "The site already ranks at position " +
      ranking.position +
      " for “" +
      ranking.query +
      "”. Review the existing page."
    );
  return null;
}
function decode(path: string) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function pickTask(
  keyword: string,
  profile: ResearchProfile,
  titles: string[],
): ModelTask {
  return {
    kind: "judge",
    state: {
      keyword,
      site: profile.name + ": " + profile.about + " " + profile.details,
      titles,
    },
    questions: {
      intent: {
        type: "choice",
        instructions: "Identify the main intent of this search phrase.",
        criteria: {
          informational: "Learn or solve a problem",
          commercial: "Compare options before a purchase",
          transactional: "Buy, install or sign up",
          navigational: "Reach a particular site",
        },
      },
      on_topic: {
        type: "noul",
        instructions:
          "Does a page answering this query fit the site and its readers?",
      },
      ...Object.fromEntries(
        titles.map((_, i) => [
          "same_" + i,
          {
            type: "noul",
            instructions:
              "Would the reader get essentially the same answer from the existing page in titles[" +
              i +
              "]? Wording variants count as the same. Shared words alone do not.",
          },
        ]),
      ),
    },
  };
}
export function pickResult(answers: JudgmentAnswers, titles: string[]) {
  const intent = answers.intent;
  const onTopic = answers.on_topic;
  if (intent?.type !== "choice" || onTopic?.type !== "noul")
    throw new Error("Incomplete topic review");
  const duplicate = titles.find((_, i) => {
    const same = answers["same_" + i];
    if (same?.type !== "noul") throw new Error("Missing page comparison");
    return same.noul >= 0.7;
  });
  return {
    intent: intent.choice,
    reason:
      onTopic.noul <= 0.3
        ? "The topic is outside the site's area of expertise."
        : duplicate
          ? "An existing page answers the same question: " + duplicate
          : null,
  };
}

export function nextPick(
  queue: Idea[],
  history: Idea[],
  now: Date,
  checks: Map<string, string>,
  refused: number,
) {
  let remaining = queue;
  const first = spacedIdea(remaining, history, now);
  let next = first;
  while (next && checks.has(next.id)) {
    if (++refused >= 4) return { first, next: undefined };
    const id = next.id;
    remaining = remaining.filter((row) => row.id !== id);
    next = spacedIdea(remaining, history, now);
  }
  return { first, next };
}
