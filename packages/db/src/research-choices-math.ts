import { day } from "./keyword-rules";

export type Candidate = {
  keyword: string;
  volume: number;
  kd: number | null;
  detectedLanguage: string | null;
  isAnotherLanguage: boolean | null;
  wider?: boolean;
  proposed?: boolean;
};

export type JudgedCandidate = {
  fit: number;
  intent: string | null;
  evergreen: number;
  pitch: number;
};

export type FilterContext = {
  kdCeiling: number;
  languageCode: string;
  blockedTopics: string[];
  takenKeywords: Set<string>;
  existingTexts: string[];
  minVolume?: number;
  pageTypeRoom?: { versus: number; listLike: number };
};

export function normalizeKeyword(text: string) {
  return text.toLowerCase().trim().replace(/\s+/g, " ");
}

export function seedKey(text: string) {
  return normalizeKeyword(text.replace(/[_-]/g, " "));
}

export function terms(text: string) {
  const words = text
    .toLowerCase()
    .match(/[\p{N}\p{L}\p{M}]+(?:[’'][\p{N}\p{L}\p{M}]+)*/gu);
  return new Set(
    words?.map((word) => {
      const singular =
        word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word;
      return singular.replace(/is(?=ed$|ation$)/, "iz");
    }),
  );
}

function overlap(left: Set<string>, right: Set<string>) {
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared;
}

export function similar(left: Set<string>, right: Set<string>) {
  const count = overlap(left, right);
  return count > 0 && count / (left.size + right.size - count) >= 0.6;
}

function covered(query: Set<string>, existing: Set<string>) {
  const count = overlap(query, existing);
  return (
    (query.size >= 3 && query.size === count) ||
    (count > 0 && count / (query.size + existing.size - count) >= 0.6)
  );
}

export function matchesBlockedTopic(keyword: string, blocked: string[]) {
  const query = terms(keyword);
  return (
    blocked.find((text) => {
      const target = terms(text);
      return target.size > 0 && overlap(target, query) === target.size;
    }) ?? null
  );
}

function languageFits(row: Candidate, language: string) {
  const base = (value: string) => value.split(/[-_]/, 1)[0]?.toLowerCase();
  return (
    !row.isAnotherLanguage &&
    (!row.detectedLanguage || base(row.detectedLanguage) === base(language))
  );
}

type PageKind = "self-promo" | "versus" | "glossary" | "listicle";

export function pageTypeOf(keyword: string): PageKind | null {
  const query = normalizeKeyword(keyword);
  if (
    /\b(?:competitors?|alternatives?|top \d+)\b/.test(query) ||
    /\b(?:top|best)\b.*\b(?:saas|software|(?:tool|app|platform|plugin|extension)s?|services)\b/.test(
      query,
    )
  )
    return "self-promo";
  if (/\b(?:vs\.?|versus)\b/.test(query)) return "versus";
  if (/^(?:what (?:does|are|is)|(?:meaning|definition) of)\b/.test(query))
    return "glossary";
  if (
    /(?:^| )(?:מתחרים|אלטרנטיבות|אלטרנטיבה|חלופות|חלופה)(?: |$)/u.test(query) ||
    /(?:^| )ה?(?:כלים|תוכנות|תוכנה|אפליקציות|אפליקציה|מערכות|פלטפורמות) (?:.* )?ה?(?:טובים|טובות|מומלצים|מומלצות)(?: |$)/u.test(
      query,
    )
  )
    return "self-promo";
  if (/(?:^מה ההבדל בין|(?:^| )לעומת)(?: |$)/u.test(query)) return "versus";
  if (
    /^(?:מה (?:זה|זו|זאת|הם|הן|הוא|היא)|מה[ויםן]|הגדר(?:ה של|ת)|פירוש|משמעות)(?: |$)/u.test(
      query,
    )
  )
    return "glossary";
  if (
    /(?:\d+ (?:דרכים|טיפים|רעיונות|סיבות|דוגמאות|טעויות)|(?:^| )הטוב(?:ים|ות) ביותר)(?: |$)/u.test(
      query,
    )
  )
    return "listicle";
  if (/\b\d+ (?:ways|tips|ideas|reasons|examples|mistakes|best)\b/.test(query))
    return "listicle";
  if (
    /^(?:top|best)\b/.test(query) &&
    !/^(?:top|best) (?:age|day|month|place|season|setting|size|temperature|time|way)s?\b/.test(
      query,
    )
  )
    return "listicle";
  return null;
}

export function pageTypeRoom(
  ageDays: number,
  recent: { keyword: string; createdAt: string }[],
  now: Date,
) {
  let comparisons = ageDays >= 56;
  let lists = 2;
  for (const [i, row] of recent.entries()) {
    const kind = pageTypeOf(row.keyword);
    if (
      kind === "versus" &&
      now.getTime() - Date.parse(row.createdAt) < 28 * day
    )
      comparisons = false;
    if (i < 10 && (kind === "glossary" || kind === "listicle")) lists--;
  }
  return { versus: Number(comparisons), listLike: Math.max(0, lists) };
}

export function opportunity({ volume, kd }: Pick<Candidate, "kd" | "volume">) {
  return volume * (1 - Math.max(0, Math.min(kd ?? 50, 100)) / 100);
}

const allDrops = {
  volume: 0,
  kd: 0,
  language: 0,
  blocked: 0,
  duplicate: 0,
  "near-duplicate": 0,
};
type DropReason = keyof typeof allDrops;

function exclusion(
  c: Candidate,
  ctx: FilterContext,
  history: Set<string>[],
  recovering: boolean,
): DropReason | null {
  const kind = pageTypeOf(c.keyword);
  if (kind === "self-promo") return "blocked";
  if (!(c.volume >= (ctx.minVolume ?? 50))) return "volume";
  if (!recovering && (c.kd === null || c.kd > ctx.kdCeiling)) return "kd";
  if (!languageFits(c, ctx.languageCode)) return "language";
  if (matchesBlockedTopic(c.keyword, ctx.blockedTopics)) return "blocked";
  if (ctx.takenKeywords.has(c.keyword)) return "duplicate";
  if (recovering) return null;
  const words = terms(c.keyword);
  if (history.some((previous) => covered(words, previous)))
    return "near-duplicate";
  if (kind && ctx.pageTypeRoom) {
    const format = kind === "versus" ? "versus" : "listLike";
    if (ctx.pageTypeRoom[format] <= 0) return "blocked";
    ctx.pageTypeRoom[format]--;
  }
  history.push(words);
  return null;
}

export function filterCandidates(raw: Candidate[], ctx: FilterContext) {
  const unique = new Map<string, Candidate>();
  for (const row of raw) {
    const keyword = normalizeKeyword(row.keyword);
    const prior = unique.get(keyword);
    if (keyword && (!prior || (prior.kd === null && row.kd !== null)))
      unique.set(keyword, { ...row, keyword });
  }
  const history = ctx.existingTexts.map(terms);
  const dropped = { ...allDrops };
  const reasons: { keyword: string; reason: DropReason }[] = [];
  const kept: Candidate[] = [];
  for (const row of unique.values()) {
    const reason = exclusion(row, ctx, history, false);
    if (!reason) kept.push(row);
    else {
      dropped[reason]++;
      reasons.push({ keyword: row.keyword, reason });
    }
  }
  kept.sort((a, b) => opportunity(b) - opportunity(a) || b.volume - a.volume);
  return { kept, dropped, reasons };
}

export function kdRecoveryKeys(
  raw: Candidate[],
  ctx: FilterContext,
  cap: number,
) {
  const eligible = new Map<string, number>();
  const known = new Set<string>();
  for (const row of raw) {
    const keyword = normalizeKeyword(row.keyword);
    if (row.kd !== null) known.add(keyword);
    if (
      !keyword ||
      known.has(keyword) ||
      exclusion({ ...row, keyword }, ctx, [], true)
    )
      continue;
    eligible.set(keyword, Math.max(row.volume, eligible.get(keyword) ?? 0));
  }
  return [...eligible.keys()]
    .filter((keyword) => !known.has(keyword))
    .sort((a, b) => eligible.get(b)! - eligible.get(a)!)
    .slice(0, Math.max(0, cap));
}

export function rejectionReason({
  fit,
  intent,
  evergreen,
  pitch,
}: JudgedCandidate) {
  const reasons: string[] = [];
  if (!(fit >= 0.7)) reasons.push(`Audience fit ${fit.toFixed(2)} below 0.70`);
  if (intent !== "commercial" && intent !== "informational")
    reasons.push(`${intent ?? "Unclear"} intent`);
  if (!(evergreen >= 0.5))
    reasons.push(`Evergreen score ${evergreen.toFixed(2)} below 0.50`);
  if (!(pitch < 0.5))
    reasons.push(
      `Competitive pitch score ${pitch.toFixed(2)} at or above 0.50`,
    );
  return reasons.join(", ");
}

export function passesJudge(verdict: JudgedCandidate) {
  return !rejectionReason(verdict);
}

export function selectRanked<
  T extends {
    keyword: string;
    volume: number;
    kd: number | null;
    cluster: string | null;
  },
>(
  ranked: T[],
  limits: {
    needed: number;
    visibleNeeded: number;
    young: boolean;
    open: string[];
  },
) {
  const topics = new Set(limits.open);
  let visible = limits.visibleNeeded;
  return ranked.map((row, i) => {
    if (i >= limits.needed)
      return {
        ...row,
        status: "deferred" as const,
        reason: "Inventory capacity reached",
      };
    if (row.volume < 10 || row.kd === null)
      return {
        ...row,
        status: "deferred" as const,
        reason: "Insufficient measured demand or difficulty",
      };
    if (limits.young && row.cluster && !topics.has(row.cluster)) {
      if (topics.size >= 2)
        return {
          ...row,
          status: "deferred" as const,
          reason: "Young site already has two active topics",
        };
      topics.add(row.cluster);
    }
    if (visible <= 0)
      return {
        ...row,
        status: "pending" as const,
        reason: "Reserved for later",
      };
    visible--;
    return {
      ...row,
      status: "approved" as const,
      reason: "Selected for the visible queue",
    };
  });
}

export function targetApprovedIdeas(articlesPerWeek: number) {
  return Math.max(6, Math.floor(articlesPerWeek) * 2);
}

export function ideasNeeded(approved: number, articlesPerWeek: number) {
  return Math.max(0, targetApprovedIdeas(articlesPerWeek) - approved);
}

export function backlogTarget(articlesPerWeek: number) {
  return Math.max(8, Math.min(100, 8 * Math.floor(articlesPerWeek)));
}

export function backlogNeeded(live: number, target: number) {
  return Math.max(0, target - live);
}

export function backlogShort(live: number, articlesPerWeek: number) {
  return live < Math.max(4, Math.floor(articlesPerWeek) * 4);
}

export function earlyResearchAllowed(state: { recent_added: number[] }) {
  return (
    state.recent_added.length < 2 ||
    state.recent_added.slice(0, 2).some((count) => count >= 2)
  );
}

export function researchEveryMs({
  recent_added: [last, prior],
}: {
  recent_added: number[];
}) {
  return (last === 0 && prior === 0 ? 28 : 6.5) * day;
}

export function isYoungSite(createdAt: string, now: number) {
  return now - Date.parse(createdAt) < 90 * day;
}
