import {
  type CrawlPage,
  type Opportunity,
  type OpportunityQuestion,
} from "@repo/contracts";
import { topicTerms } from "./topic-clustering";

const terms = (value: string) => new Set(topicTerms(value));
function coverage(needed: Set<string>, available: Set<string>) {
  if (!needed.size) return 0;
  let count = 0;
  for (const word of needed) if (available.has(word)) count++;
  return count / needed.size;
}

export function pageKey(url: string) {
  const parsed = URL.parse(url);
  return parsed
    ? parsed.hostname.replace(/^www\./, "") + parsed.pathname.replace(/\/$/, "")
    : url;
}

export function pageIndex(pages: CrawlPage[]) {
  const incoming = new Set<string>();
  for (const p of pages)
    for (const link of p.links)
      if (pageKey(link) !== pageKey(p.url)) incoming.add(pageKey(link));
  const seen = new Set<string>();
  return pages.flatMap((page) => {
    const canonical = pageKey(page.canonical ?? page.url);
    if (seen.has(canonical) || page.purpose === "other") return [];
    seen.add(canonical);
    const title = page.title || page.subject || page.url;
    const heading = [title, ...page.headings].join(" ");
    const sentences = [
      ...new Set(
        [
          page.description,
          ...page.text.split(/(?<=[.!?])\s+|\n+/),
          heading,
        ].filter((t): t is string => !!t),
      ),
    ];
    const text = sentences.join(" ");
    return [
      {
        title,
        page,
        heading: terms(heading),
        words: terms(text),
        sentences: sentences.map((text) => ({ text, words: terms(text) })),
        linked: incoming.has(canonical) || incoming.has(pageKey(page.url)),
      },
    ];
  });
}
type Index = ReturnType<typeof pageIndex>;
export function matchingPages(
  index: Index,
  title: string,
  questions: OpportunityQuestion[],
  search: Opportunity["search"],
) {
  const query = terms(title);
  const preferred = new Set(
    questions.flatMap((q) => (q.targetUrl ? [pageKey(q.targetUrl)] : [])),
  );
  const linked = new Set(search.map((s) => pageKey(s.page)));
  return index
    .flatMap((entry) => {
      const key = pageKey(entry.page.url);
      const exact = coverage(query, entry.heading) === 1;
      const match = coverage(query, entry.words);
      if (!exact && !linked.has(key) && (match < 0.6 || query.size * match < 2))
        return [];
      const candidates = entry.sentences.map((s) => ({
        text: s.text,
        fit: coverage(query, s.words),
      }));
      const best = candidates.sort((a, b) => b.fit - a.fit)[0];
      if (!exact && !linked.has(key) && (best?.fit ?? 0) < 0.6) return [];
      const evidence = best?.text.slice(0, 280) ?? entry.title;
      const score =
        Number(exact) * 4 +
        Number(linked.has(key)) * 2 +
        Number(preferred.has(key)) +
        match;
      return [{ ...entry, exact, score, evidence }];
    })
    .sort((a, b) => b.score - a.score || a.page.url.localeCompare(b.page.url));
}

const requirements = [
  ["batch processing", /\b(batch|bulk|multiple files|at once)\b/i],
  [
    "unrestricted use",
    /\b(unlimited|unrestricted|no restrictions|without restrictions)\b/i,
  ],
  ["a free option", /\bfree\b/i],
  ["offline access", /\boffline\b/i],
  ["an API", /\bapi\b/i],
  ["automation", /\b(?:automatic(?:ally)?|automate[ds]?|automation)\b/i],
] as const;
const negative =
  /\b(?:not|doesn.t|don.t|cannot|can.t|unsupported|coming soon|no support)\b/i;

export function unsupported(index: Index, request: string) {
  const claims = index
    .filter((e) => e.page.purpose !== "article")
    .flatMap((e) => e.sentences.filter((s) => !negative.test(s.text)));
  for (const [label, pattern] of requirements) {
    if (pattern.test(request) && !claims.some((s) => pattern.test(s.text)))
      return label;
  }
  const tasks = request.matchAll(
    /\b(remove|convert|restore|generate|export|integrate|sync|translate|create|add|schedule|import|connect|send|resize|transcribe|detect|animate|download|upload|process|publish|track)\s+(?:an? |the )?(.{2,80}?)(?=\s+(?:and|or|for|from|to|in|on|with|without|using)\b|[,;?!]|$)/gi,
  );
  for (const task of [...tasks].reverse()) {
    const object = task[2]!.trim();
    const target = terms(object);
    if (!target.size) continue;
    const verb = task[1]!.toLowerCase();
    const canAct = claims.some(
      (s) =>
        coverage(target, s.words) === 1 &&
        (verb === "add" ||
          verb === "create" ||
          s.words.has(verb) ||
          s.words.has(verb.replace(/e$/, "") + "ing")),
    );
    if (!canAct) return task[0].trim();
  }
  return null;
}

const guideFormat =
  /\b(how (?:to|do I|can I)|tutorials?|guides?|examples?|tips|best practices|walkthrough)\b/gi;

export function featureLimit(index: Index, title: string) {
  const subject = terms(title.replace(guideFormat, " "));
  if (subject.size < 2) return;
  for (const entry of index) {
    if (entry.page.purpose === "article") continue;
    const limit = entry.sentences.find(
      (s) =>
        /\b(?:unsupported|coming soon|not (?:yet )?(?:supported|available|offered|possible|included)|(?:do(?:es)? not|do(?:es)?n['’]t|no longer) (?:support|offer|allow)|cannot|can['’]t)\b/i.test(
          s.text,
        ) && coverage(subject, s.words) === 1,
    );
    if (limit) return { ...entry, evidence: limit.text.slice(0, 280) };
  }
}

export function guideFeature(
  index: Index,
  title: string,
  questions: OpportunityQuestion[],
) {
  if (
    ![title, ...questions.map((q) => q.text)].some((t) => t.match(guideFormat))
  )
    return;
  const subject = title.replace(guideFormat, " ");
  const words = terms(subject);
  if (words.size < 2 || unsupported(index, subject)) return;
  return matchingPages(index, subject, [], []).find(
    (p) =>
      p.page.purpose !== "article" &&
      !negative.test(p.evidence) &&
      coverage(words, terms(p.evidence)) === 1,
  );
}
