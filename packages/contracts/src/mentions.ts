import { z } from "zod/mini";

export const MENTION_RULE = "mentions-v2";

const count = z.int().check(z.nonnegative());
const position = z.nullable(z.int().check(z.positive()));
const span = { name: z.string(), start: count, end: count };
export const mentionReview = z
  .strictObject({
    ...span,
    accept: z.boolean(),
  })
  .check(z.refine((row) => row.end > row.start));
export const mentionEntity = z.object({
  owner: z.optional(z.string()),
  name: z.string(),
  aliases: z.array(z.string()),
  exclusions: z.array(z.string()),
  domains: z.optional(z.array(z.string())),
  excludedPages: z.optional(z.array(z.string())),
});
export const mention = z.object({
  ...span,
  quote: z.string(),
  product: z.optional(z.string()),
  kind: z.enum(["name", "alias", "domain"]),
  review: z.nullable(z.enum(["common_word", "ambiguous"])),
  order: position,
  prominence: z.nullable(z.number().check(z.gte(0), z.lte(1))),
  rank: position,
  topThree: z.nullable(z.boolean()),
  recommended: z.nullable(z.boolean()),
});
export type Mention = z.infer<typeof mention>;
export type MentionReview = z.infer<typeof mentionReview>;
export type MentionEntity = z.infer<typeof mentionEntity>;

type Range = { start: number; end: number };
type Candidate = Range &
  Pick<Mention, "name" | "kind" | "product"> & { common: boolean };
const commonWords = new Set(
  "a an and as at be best by for from in is it of on or the to with about air apple arc base block bolt book box brand buffer calendar chat cloud code compass contact content copy cursor data design digital docs drive edge excel file flow focus forms free front ghost help home hub idea index key line linear link loom map maps medium memory meta monday motion name notion office one open orange page pages paper perplexity pilot platform plus product pro project scale search service services sheet sheets shop signal simple site sites slack space spark square stream stripe super support target team teams tools top type web website windows wise word work workspace zoom".split(
    " ",
  ),
);

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
const hidden = new RegExp(
  [
    /```[\s\S]*?(?:```|(?![\s\S]))/,
    /~~~[\s\S]*?(?:~~~|(?![\s\S]))/,
    /<[^>\n]+>/,
    /!\[[^\]\n]*\]\([^\n)]*\)/,
    /\]\([^\n)]*\)/,
    /^[ \t]*\[[^\]\n]*\]:[^\n]+/,
    /(?:https?:\/\/|ftp:\/\/|mailto:|\/\/)[^\s<>"'`\]]+/,
    /(?<![\w.+-])[\w.+-]+@[\w.-]+/,
    /(?<![\p{L}\p{N}.-])(?<host>(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,})(?<path>[/?#][^\s<>"'`\]]*)?/u,
  ]
    .map((pattern) => pattern.source)
    .join("|"),
  "gimu",
);

function fold(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replaceAll("ς", "σ")
    .replace(/[*_`~\u200b\ufeff]/g, "")
    .replace(/[\p{Pd}\t ]+/gu, " ");
}

function indexText(text: string) {
  let value = "";
  const offsets: Range[] = [];
  const hosts: (Range & { host: string })[] = [];
  let cursor = 0;
  function append(end: number) {
    for (const { segment, index } of graphemes.segment(
      text.slice(cursor, end),
    )) {
      const part = fold(segment);
      if (!part || (part === " " && value.endsWith(" "))) continue;
      const start = cursor + index;
      value += part;
      for (let i = 0; i < part.length; i++)
        offsets.push({ start, end: start + segment.length });
    }
  }
  for (const match of text.matchAll(hidden)) {
    const start = match.index;
    append(start);
    cursor = start + match[0].length;
    if (match.groups?.host && !match.groups.path)
      hosts.push({ host: domain(match.groups.host), start, end: cursor });
    value += "\0";
    offsets.push({ start, end: cursor });
  }
  append(text.length);
  return { value, offsets, hosts };
}

function domain(host: string) {
  return URL.parse("https://" + host)?.hostname.replace(/^www\./, "") ?? "";
}

function occurrences(index: ReturnType<typeof indexText>, word: string) {
  const hits: Range[] = [];
  if (!word) return hits;
  const { value, offsets } = index;
  let end = 0;
  while (end < value.length) {
    const start = value.indexOf(word, end);
    if (start < 0) break;
    end = start + word.length;
    if (
      /[\p{L}\p{M}\p{N}]$/u.test(value.slice(Math.max(0, start - 2), start)) ||
      /^[\p{L}\p{M}\p{N}]/u.test(value.slice(end, end + 2))
    )
      continue;
    hits.push({ start: offsets[start]!.start, end: offsets[end - 1]!.end });
  }
  return hits;
}

function candidates(text: string, entities: readonly MentionEntity[]) {
  const index = indexText(text);
  const groups = new Map<string, Candidate[]>();
  function add(hit: Candidate) {
    const key = hit.start + ":" + hit.end;
    const group = groups.get(key) ?? [];
    const position = group.findIndex((other) => other.name === hit.name);
    if (position < 0) group.push(hit);
    else if (hit.kind === "name" && group[position]!.kind === "alias")
      group[position] = hit;
    groups.set(key, group);
  }
  for (const { name, owner, aliases, exclusions, domains } of entities) {
    const blocked = exclusions.flatMap((label) =>
      occurrences(index, fold(label).trim()),
    );
    for (const label of [name, ...aliases]) {
      const word = fold(label).trim();
      const common = commonWords.has(word) || /^[\p{L}\p{N}]{1,2}$/u.test(word);
      for (const { start, end } of occurrences(index, word)) {
        if (!blocked.some((skip) => skip.start < end && skip.end > start))
          add({
            name: owner ?? name,
            ...(owner && { product: name }),
            start,
            end,
            kind: label === name ? "name" : "alias",
            common,
          });
      }
    }
    if (domains?.length) {
      const known = new Set(domains.map(domain).filter(Boolean));
      for (const { host, start, end } of index.hosts) {
        if (known.has(host))
          add({ name, start, end, kind: "domain", common: false });
      }
    }
  }
  return [...groups.values()];
}

function select(
  text: string,
  entities: readonly MentionEntity[],
  reviews: readonly MentionReview[],
) {
  const selected: (Omit<Candidate, "common"> & Pick<Mention, "review">)[] = [];
  const occupied = new Uint8Array(text.length);
  const specificity = (group: Candidate[]) => group[0]!.end - group[0]!.start;
  for (const group of candidates(text, entities).sort(
    (a, b) => specificity(b) - specificity(a),
  )) {
    const { start, end } = group[0]!;
    if (occupied.subarray(start, end).includes(1)) continue;
    occupied.fill(1, start, end);
    const decisions = reviews.filter((r) => r.start === start && r.end === end);
    const decision = (hit: Candidate) =>
      decisions.find((r) => r.name === hit.name) ??
      decisions.find(
        (r) =>
          r.name === hit.product &&
          !group.some((other) => other.name === r.name),
      );
    const accepted = group.filter((hit) => decision(hit)?.accept);
    const options = accepted.length
      ? accepted
      : group.filter((hit) => !decision(hit));
    for (const { common, ...hit } of options) {
      const review =
        (accepted.length || group.length) > 1
          ? "ambiguous"
          : common && !accepted.length
            ? "common_word"
            : null;
      selected.push({ ...hit, review });
    }
  }
  return selected.sort((a, b) => a.start - b.start);
}

function rankedPositions(
  text: string,
  starts: Map<number, Range & { name: string }>,
) {
  const rows = [
    ...text.matchAll(
      /^[ \t]{0,3}[*_]{0,2}(?:#(\d{1,2})[:.)]?|(\d{1,2})[.)])[*_]{0,2}[ \t]+[[_`*]*/gm,
    ),
  ];
  const ranks = new Map<number, number>();
  if (
    rows.length < 2 ||
    rows.some((row, i) => Number(row[1] ?? row[2]) !== i + 1)
  )
    return ranks;
  const intro =
    text.slice(0, rows[0]!.index).trimEnd().split("\n").at(-1) ?? "";
  if (
    /\b(?:unranked|in no (?:particular )?order|alphabetical(?:ly)?|not (?:a ranking|in order|ranked)|random order|steps|instructions)\b/i.test(
      intro,
    )
  )
    return ranks;
  const heads = rows.map((row) => row.index + row[0].length);
  const entries = heads.map((pos) => starts.get(pos));
  const cue =
    /\b(?:top|ranked|ranking|rankings|best|order of preference|highest to lowest)\b/i.test(
      intro,
    );
  if (!cue && !rows.every((row) => row[1])) {
    for (const entry of entries) {
      if (
        !entry ||
        !/^[*_\x60\]]*(?:[ \t]*[:\p{Pd}]|[ \t]*(?:\r?\n|$))/u.test(
          text.slice(entry.end),
        )
      )
        return ranks;
    }
  }
  const seen = new Set<string>();
  for (const [i, pos] of heads.entries()) {
    const name = entries[i]?.name;
    if (!name) continue;
    if (seen.has(name)) return new Map<number, number>();
    seen.add(name);
    ranks.set(pos, i + 1);
  }
  return ranks;
}

function recommendation(text: string, start: number) {
  const before = text
    .slice(Math.max(0, start - 100), start)
    .replace(/[*_`[]/g, "")
    .trimEnd();
  if (
    /\b(?:do not|don't|would not|wouldn't|cannot|can't) recommend$|\b(?:i|we) (?:would )?avoid$/i.test(
      before,
    )
  )
    return false;
  if (
    /\b(?:i|we) (?:would |strongly |highly )?recommend(?: using| choosing)?$|\b(?:my|our) (?:top pick|first choice|recommendation) is$/i.test(
      before,
    )
  )
    return true;
  return null;
}

export function extractMentions(
  text: string,
  entities: readonly MentionEntity[],
  reviews?: readonly MentionReview[],
): Mention[] {
  const hits = select(text, entities, reviews ?? []);
  const confirmed = hits.filter((h) => !h.review && h.kind !== "domain");
  const ranks = rankedPositions(
    text,
    new Map(confirmed.map((h) => [h.start, h])),
  );
  const order = new Map<string, number>();
  return hits.map((hit) => {
    const { name, start, end } = hit;
    const counted = !hit.review && hit.kind !== "domain";
    if (counted && !order.has(name)) order.set(name, order.size + 1);
    const rank = counted ? (ranks.get(start) ?? null) : null;
    return {
      ...hit,
      quote: text.slice(start, end),
      order: counted ? order.get(name)! : null,
      prominence: counted ? start / text.length : null,
      rank,
      topThree: rank === null ? null : rank <= 3,
      recommended: counted ? recommendation(text, start) : null,
    };
  });
}
