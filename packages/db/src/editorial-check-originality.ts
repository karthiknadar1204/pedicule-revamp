import { createHash } from "node:crypto";
import type {
  ArticleDraft,
  ArticlePlan,
  EditorialIssue,
} from "@repo/contracts";
import { evidenceHashes } from "./article-evidence-sources";
import { outlineSignature, urlSegment } from "./article-writer-plan";
import type { EditorialContext } from "./editorial-context";
import { proseLines, inlineCode, inlineLink } from "./editorial-check-numbers";

function rolling(tokens: string[], size: number) {
  const phrases = new Set<string>();
  for (let end = size; end <= tokens.length; end++)
    phrases.add(tokens.slice(end - size, end).join(" "));
  return [...phrases];
}
function features(title: string, markdown: string, keyword: string) {
  const body = proseLines(markdown)
    .lines.join("\n")
    .replace(inlineCode, " ")
    .replace(inlineLink, " ")
    .replace(/^# .+$/m, "")
    .replace(/[*_>|]/g, " ");
  const tokenize = (t: string) =>
    t.toLowerCase().match(/[\p{L}\p{M}\p{N}']+/gu) ?? [];
  const headings = [...body.matchAll(/^##[ \t]+(.+)/gm)].map((m) => m[1]!);
  const opening =
    body
      .split(/\n\s*\n/)
      .find((p) => p.trim().length > 40 && !p.trim().startsWith("#")) ?? "";
  return {
    outline: outlineSignature(title, headings, keyword),
    opening: rolling(tokenize(opening).slice(0, 12), 6),
    phrases: rolling(tokenize(body), 5),
    headings,
  };
}
const digest = (phrase: string) =>
  createHash("sha256").update(phrase).digest("base64url").slice(0, 16);
export function editorialSignature(
  plan: ArticlePlan,
  draft: ArticleDraft,
  keyword: string,
) {
  const { outline, opening, phrases } = features(
    plan.title,
    draft.markdown,
    keyword,
  );
  return [
    ...outline,
    `final:${opening.map(digest).join(" ")}:${phrases.map(digest).join(" ")}`,
  ];
}

function similarity(a: string[], b: string[]) {
  const first = new Set(a),
    second = new Set(b);
  const both = [...first].filter((p) => second.has(p)).length;
  return both ? both / (first.size + second.size - both) : 0;
}
function checkCorpus(
  { draft, input, plan, corpus }: EditorialContext,
  issues: EditorialIssue[],
) {
  const here = features(plan.title, draft.markdown, input.keyword);
  const recent = corpus
    .filter((p) => !input.target || p.slug !== urlSegment(input.target))
    .slice(0, 8);
  const frequency = new Map<string, number>();
  const own = new Set(here.phrases);
  for (const entry of recent) {
    const other = features(entry.title, entry.markdown, entry.keyword);
    const match = here.opening.find((s) => other.opening.includes(s));
    if (match)
      issues.push({
        code: "opening_overlap",
        severity: "block",
        message: `The introduction repeats “${match}” from “${entry.title}”. Start from a different example.`,
        passage: match,
      });
    if (similarity(here.outline.slice(1), other.outline.slice(1)) > 0.6) {
      const shared = here.headings.filter((h) =>
        other.outline.includes(
          outlineSignature("", [h], input.keyword)[1] ?? "-",
        ),
      );
      issues.push({
        code: "heading_overlap",
        severity: "block",
        message: `Most headings repeat the structure of “${entry.title}”. Change how this article approaches the topic.`,
        passage: shared.join(" · "),
      });
    }
    for (const p of other.phrases)
      if (own.has(p)) frequency.set(p, (frequency.get(p) ?? 0) + 1);
  }
  const frequent = [...frequency]
    .filter(([, n]) => n >= Math.max(2, recent.length / 2))
    .map(([phrase]) => phrase);
  if (frequent.length > 3)
    issues.push({
      code: "phrase_overlap",
      severity: "block",
      message: `${frequent.length} repeated phrases appear in at least half the recent articles. Rewrite ${frequent.slice(0, 8).join(" · ")}.`,
      passage: frequent[0],
    });
  const openings = here.opening.map(digest),
    phrases = here.phrases.map(digest);
  const flags = new Set<string>();
  for (const other of input.crossSite.slice(0, 20)) {
    const [, start = "", body = ""] =
      other.find((e) => e.startsWith("final:"))?.split(":") ?? [];
    if (start.split(" ").some((s) => openings.includes(s)))
      flags.add("opening");
    if (
      similarity(
        here.outline.slice(1),
        other.slice(1).filter((h) => !h.startsWith("final:")),
      ) > 0.6
    )
      flags.add("heading");
    if (body && similarity(phrases, body.split(" ")) > 0.15)
      flags.add("phrase");
  }
  for (const code of flags)
    issues.push({
      code: code + "_overlap",
      severity: "block",
      message: `Change the ${code === "phrase" ? "phrasing" : code === "heading" ? "section structure" : "introduction"} to distinguish this draft from an existing article on this subject.`,
    });
}

function overlap(hashes: number[], source: Set<number>) {
  let hits = 0,
    run = 0,
    longest = 0;
  for (const n of hashes) {
    if (!source.has(n)) {
      run = 0;
      continue;
    }
    hits++;
    longest = Math.max(longest, ++run + 7);
  }
  return { longest, fraction: hits / Math.max(hashes.length, 1) };
}

export function checkOriginality(
  ctx: EditorialContext,
  issues: EditorialIssue[],
) {
  checkCorpus(ctx, issues);
  const text = proseLines(ctx.draft.markdown)
    .lines.join("\n")
    .replace(inlineCode, " ")
    .replace(inlineLink, "$1")
    .replace(/"[^"\n]{20,}"|“[^”\n]{20,}”|「[^」\n]{8,}」|«[^»\n]{20,}»/g, " ");
  const hashes = (s: string) => [
    ...evidenceHashes(s, ctx.input.market.language),
  ];
  const all = hashes(text);
  const sections = text
    .split(/(?=^## )/m)
    .map((s) => ({ section: s.split("\n", 1)[0]!, ids: hashes(s) }));
  for (const source of ctx.evidence.sources) {
    if (!source.shingles.length) continue;
    const set = new Set(source.shingles);
    const { fraction, longest } = overlap(all, set);
    if (fraction <= 0.08 && longest < 25) continue;
    const matches = sections
      .map(({ section, ids }) => ({ section, ...overlap(ids, set) }))
      .filter((m) => m.longest)
      .sort((a, b) => b.longest - a.longest || b.fraction - a.fraction)
      .slice(0, 3);
    for (const match of matches.length ? matches : [null])
      issues.push({
        code: "source_overlap",
        severity: "block",
        passage: match?.section,
        message: `${source.host} matches ${Math.round(fraction * 100)}% of eight-word phrases with a longest run of ${longest} words. Paraphrase or mark a short attributed quotation.`,
      });
  }
}
