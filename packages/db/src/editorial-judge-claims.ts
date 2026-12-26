import { createHash } from "node:crypto";
import { safeUrl } from "@repo/contracts";
import type {
  EditorialClaim,
  EditorialIssue,
  EvidenceSheet,
  JudgmentAnswers,
  JudgmentQuestions,
  ModelTask,
} from "@repo/contracts";
import { ArticleModelError, type ArticleRuntime } from "./article-runtime";
import {
  inlineLink as link,
  inlineCode,
  editorialNumbers,
  editorialUnits,
  numberSupported,
} from "./editorial-check-numbers";
import { overlap } from "./content-order";
import type { EditorialContext } from "./editorial-context";

type Claim = {
  raw: string;
  section: string;
  start: number;
  text: string;
  figures: string[];
  links: string[];
};
type Passage = { id: string; url: string; quote: string; own: boolean };

const cleaned = (text: string) =>
  text
    .replace(link, "$1")
    .replace(/^\s*(?:[-*+>]|\d+[.)])\s+/u, "")
    .replace(/\*\*/g, "")
    .trim();
function context(raw: string, source: string, index: number) {
  if (raw.startsWith("|")) {
    const table = source.slice(0, index).trimEnd().split("\n");
    const recent: string[] = [];
    while (table.at(-1)?.trimStart().startsWith("|"))
      recent.unshift(table.pop()!);
    if (recent.length >= 2) return cleaned(recent[0]!) + "\n" + cleaned(raw);
  }
  const display = cleaned(raw);
  if (!/[:：]\s*$/u.test(raw)) return display;
  const after = source
    .slice(index + raw.length)
    .trimStart()
    .split("\n");
  const list: string[] = [];
  for (const line of after) {
    if (!/^\s*(?:[-*+]|\d+[.)])\s+/u.test(line) || list.length >= 12) break;
    list.push(cleaned(line));
  }
  return [display, ...list].join("\n");
}
export function reviewableClaims(markdown: string, language: string) {
  const units: Claim[] = [];
  const seen = new Set<string>();
  for (const { raw, section, start } of editorialUnits(markdown, language)) {
    if (/^#{1,6}\s/.test(raw)) continue;
    const visible = raw.replace(inlineCode, "");
    const links = [...new Set([...visible.matchAll(link)].map((m) => m[2]!))];
    const figures = editorialNumbers(
      visible.replace(link, " ").replace(/^\d+[.)]\s+/, ""),
      language,
    );
    const key = section + "\n" + raw;
    if ((!links.length && !figures.length) || seen.has(key)) continue;
    seen.add(key);
    const text = context(raw, markdown, start);
    if (
      !text ||
      (!figures.length &&
        !cleaned(raw.replace(link, "")).replace(/[\s().,:|-]/g, ""))
    )
      continue;
    units.push({ raw, text, section, links, figures, start });
  }
  const weight = (u: Claim) =>
    Number(u.links.length > 0) * 2 + Number(u.figures.length > 0);
  units.sort((a, b) => weight(b) - weight(a));
  return {
    units: units.slice(0, 60),
    overflow: Math.max(0, units.length - 60),
  };
}
export function claimEvidence(
  unit: Claim,
  sheet: Pick<EvidenceSheet, "facts" | "site">,
  language: string,
) {
  const { facts, site } = sheet;
  const pages = site.pages.flatMap((p) =>
    [...p.says, [p.title, p.snippet].join(". ")].map((quote) => ({
      id: "S" + p.n,
      url: p.url,
      quote,
      own: true,
    })),
  );
  const product = [site.about, ...site.ownerFacts]
    .filter(Boolean)
    .map((quote) => ({ id: "site", url: site.url, quote, own: true }));
  const passages = [
    ...pages,
    ...product,
    ...facts.map(({ id, url, quote }) => ({ id, url, quote, own: false })),
  ];
  const ranked = passages
    .map((p) => ({
      p,
      match: overlap(unit.text, p.quote, language),
      cited: unit.links.includes(p.url),
      figure: unit.figures.some((f) => numberSupported(f, p.quote)),
    }))
    .sort((a, b) => Number(b.figure) - Number(a.figure) || b.match - a.match);
  const options = [
    ...ranked.filter((x) => x.p.own && x.figure),
    ...ranked.filter((x) => !x.p.own).slice(0, 3),
    ...ranked.filter((x) => x.p.own).slice(0, 2),
    ...ranked.filter((x) => x.p.own && (x.cited || x.p.id === "site")),
    ...ranked.filter((x) => x.cited),
  ];
  const seen = new Set<string>();
  const selected: Passage[] = [];
  let chars = 0;
  for (const { p } of options) {
    const key = p.url + "\n" + p.quote;
    if (!p.quote.trim() || seen.has(key) || p.quote.length + chars + 20 > 24000)
      continue;
    seen.add(key);
    chars += p.quote.length + 20;
    selected.push(p);
    if (selected.length === 250) break;
  }
  return selected;
}

type JudgeTask = Extract<ModelTask, { kind: "judge" }>;
export async function evaluate(
  cache: string,
  task: JudgeTask,
  runtime: ArticleRuntime,
) {
  const id = createHash("sha256")
    .update(JSON.stringify(task))
    .digest("hex")
    .slice(0, 32);
  const result = await runtime.model(cache + "-" + id, "judge", task);
  if (!result.answers)
    throw new ArticleModelError(
      "The reviewer did not return a complete set of answers.",
    );
  return result.answers;
}
export function claimQuestions(passages: Passage[], unit: Claim): JudgeTask {
  const criteria: Record<string, string> = {
    none: "No single passage supports this claim with the same meaning and conditions.",
  };
  const conflicts: Record<string, string> = {
    none: "No passage directly conflicts with a material claim about the same subject under the same conditions.",
  };
  const evidence = passages.map((p, i) => {
    const id = "p" + i;
    criteria[id] = "Passage " + id + " directly supports the claim in context.";
    conflicts[id] =
      "Passage " +
      id +
      " establishes a different value, condition, combination or assertion.";
    return {
      id,
      source: p.own ? "owner" : "external",
      url: p.url,
      quote: p.quote,
      cited: unit.links.includes(p.url),
    };
  });
  const questions: JudgmentQuestions = {
    support: {
      type: "choice",
      instructions:
        "Choose a single passage only if it supports every material factual assertion in the claim. If different passages are needed for different assertions, choose none. Respect units, conditions and scope. Prefer cited evidence when equally strong. A URL or a shared phrase by itself is insufficient.",
      criteria,
    },
    conflict: {
      type: "choice",
      instructions:
        "Independently identify the single passage that most clearly disproves this claim. For this site's offer, choose its own precise price or plan description. Select none if evidence is merely incomplete, refers to a different service, or makes a compatible statement.",
      criteria: conflicts,
    },
    contradiction: {
      type: "noul",
      instructions:
        "A passage directly conflicts with this claim about the same entity under the same conditions. Distinguish advice to avoid a mistake from a denial of the advice.",
    },
    reasoning: {
      type: "noul",
      instructions:
        "This is advice, an example, conditional reasoning, or navigation. It makes no unsupported assertion of objective fact, product capability, tested outcome, or personal experience.",
    },
  };
  if (
    passages.some(
      (p) =>
        p.own &&
        (unit.figures.length ||
          (unit.links.includes(p.url) && /\p{Nd}/u.test(unit.text))),
    )
  )
    questions.offer = {
      type: "noul",
      instructions:
        "The claim misstates this site's offer. Check each price against the owner's matching plan, size, limits and billing period in ONE passage. Mark mismatched combinations even if each individual value occurs. Answer false if this is unrelated to the owner's offer.",
    };
  return {
    kind: "judge",
    questions,
    state: { claim: unit.text, section: unit.section, passages: evidence },
  };
}
function probability(answers: JudgmentAnswers, id: string) {
  const answer = answers[id];
  return answer?.type === "noul" ? answer.noul : 0;
}
export function resolveClaim(
  unit: Claim,
  evidence: Passage[],
  results: JudgmentAnswers[],
) {
  let best: Passage | undefined;
  let conflict: Passage | undefined, ownerConflict: Passage | undefined;
  let conflictConfidence = 0,
    ownerConfidence = 0;
  let support = 0,
    contradiction = 0,
    offer = 0,
    reasoning = 0;
  for (const [batch, answers] of results.entries()) {
    const a = answers.support;
    if (a?.type !== "choice") continue;
    const pick =
      a.choice === "none"
        ? undefined
        : evidence[batch * 31 + Number(a.choice.slice(1))];
    const opposed = answers.conflict;
    if (opposed?.type === "choice" && opposed.choice !== "none") {
      const candidate = evidence[batch * 31 + Number(opposed.choice.slice(1))];
      if (candidate && opposed.confidence > conflictConfidence) {
        conflict = candidate;
        conflictConfidence = opposed.confidence;
      }
      if (candidate?.own && opposed.confidence > ownerConfidence) {
        ownerConflict = candidate;
        ownerConfidence = opposed.confidence;
      }
    }
    if (pick && a.confidence > support) {
      best = pick;
      support = a.confidence;
    }
    contradiction = Math.max(
      contradiction,
      probability(answers, "contradiction"),
    );
    offer = Math.max(offer, probability(answers, "offer"));
    reasoning = Math.max(reasoning, probability(answers, "reasoning"));
  }
  const issues: EditorialIssue[] = [];

  const verdict = (
    status: EditorialClaim["verdict"],
    reason: string,
    confidence: number,
    code: string,
    severity: EditorialIssue["severity"],
  ) => {
    const selected =
      code === "own_offer"
        ? ownerConflict
        : status === "contradicted"
          ? conflict
          : best;
    const factIds = selected && selected.id !== "site" ? [selected.id] : [];
    const message =
      selected && (status === "contradicted" || selected.own)
        ? reason +
          " " +
          (selected.own ? "Site" : "Source") +
          " evidence: “" +
          selected.quote +
          "”"
        : reason;
    if (code)
      issues.push({
        code,
        severity,
        confidence,
        passage: unit.raw,
        message,
        factIds,
      });
    return {
      claim: {
        text: unit.text,
        verdict: status,
        reason: message,
        ...(selected && { quote: selected.quote }),
        confidence,
        factIds,
      },
      issues,
      best,
    };
  };
  if (offer >= 0.7)
    return verdict(
      "contradicted",
      "Match this price, plan, period and limits to a single offer on the owner's page or remove it.",
      offer,
      "own_offer",
      "block",
    );
  if (!best && contradiction >= 0.7)
    return verdict(
      "contradicted",
      "The source contradicts this statement. Correct it or remove it.",
      contradiction,
      "contradiction",
      unit.figures.length || !unit.links.length || contradiction >= 0.9
        ? "block"
        : "warning",
    );
  if (best && support >= 0.5)
    return verdict(
      "supported",
      "The selected passage supports the statement.",
      support,
      "",
      "warning",
    );
  if (best)
    return verdict(
      "weak",
      "The passage provides weak support. Narrow the statement to what the source establishes.",
      support,
      "weak_evidence",
      unit.figures.length ? "block" : "warning",
    );
  if (reasoning >= 0.6 && !unit.figures.length)
    return verdict(
      "reasoning",
      "This is advice or reasoning without a matching source passage.",
      reasoning,
      "reasoning",
      "warning",
    );
  const owned = evidence.filter((p) => p.own && unit.links.includes(p.url));
  if (
    unit.figures.length &&
    unit.links.every((url) => owned.some((p) => p.url === url)) &&
    unit.figures.every((n) => owned.some((p) => numberSupported(n, p.quote)))
  )
    return verdict(
      "weak",
      "This site's page confirms the values but only partially supports the surrounding explanation.",
      0,
      "owner_context",
      "warning",
    );
  const supportedNumbers =
    unit.figures.length &&
    !unit.links.length &&
    unit.figures.every((n) =>
      evidence.some((p) => numberSupported(n, p.quote)),
    );
  if (supportedNumbers && reasoning >= 0.6)
    return verdict(
      "reasoning",
      "The figures are sourced. The conclusion is the author's reasoning.",
      reasoning,
      "reasoning",
      "warning",
    );
  return verdict(
    "weak",
    "No supplied passage establishes this claim. Support it with a specific source or remove it.",
    0,
    "unsupported_claim",
    "block",
  );
}

async function review(
  unit: Claim,
  ctx: EditorialContext,
  runtime: ArticleRuntime,
) {
  const evidence = claimEvidence(unit, ctx.evidence, ctx.input.market.language);
  const answers: JudgmentAnswers[] = [];
  try {
    for (let i = 0; i < evidence.length; i += 31)
      answers.push(
        await evaluate(
          ctx.cacheKey + "-claim",
          claimQuestions(evidence.slice(i, i + 31), unit),
          runtime,
        ),
      );
  } catch (error) {
    if (
      !(error instanceof ArticleModelError) ||
      !/\((?:invalid_answer|missing_answer|invalid_json|invalid_output|truncated)\)/.test(
        error.message,
      )
    )
      throw error;
    const reason = "The reviewer returned an incomplete answer for this claim.";
    const claim: EditorialClaim = {
      text: unit.text,
      verdict: "unjudged",
      reason,
      confidence: 0,
      factIds: [],
    };
    const issue: EditorialIssue = {
      code: "unjudged",
      severity: "warning",
      message: reason,
      passage: unit.raw,
    };
    return { claim, issues: [issue], best: undefined };
  }
  return resolveClaim(unit, evidence, answers);
}

export function citationEdit(
  unit: Claim,
  verdict: EditorialClaim["verdict"],
  best: Passage | undefined,
  internal: boolean,
  target: string | null,
) {
  if (!unit.links.length) return unit.raw;
  const visible = unit.raw.replace(inlineCode, (m) => " ".repeat(m.length));
  const markers = [...visible.matchAll(link)];
  const citation = markers.find(
    (m) => m[1] === URL.parse(m[2]!)?.hostname.replace(/^www\./, ""),
  );
  if (!citation) return unit.raw;
  if (
    verdict === "supported" &&
    best &&
    best.id !== "site" &&
    !unit.links.includes(best.url) &&
    (!best.own || internal) &&
    best.url !== target
  ) {
    const label = URL.parse(best.url)?.hostname.replace(/^www\./, "");
    if (!label || !safeUrl(best.url) || /[\s<>[\]()]/u.test(best.url))
      return unit.raw;
    return (
      unit.raw.slice(0, citation.index) +
      "[" +
      label +
      "](" +
      best.url +
      ")" +
      unit.raw.slice(citation.index + citation[0].length)
    );
  }
  if (verdict === "reasoning" || verdict === "contradicted") {
    let fixed = unit.raw;
    for (const m of markers.reverse()) {
      if (m[1] !== URL.parse(m[2]!)?.hostname.replace(/^www\./, "")) continue;
      const end = m.index + m[0].length;
      const brackets = fixed[m.index - 1] === "(" && fixed[end] === ")" ? 1 : 0;
      fixed = fixed.slice(0, m.index - brackets) + fixed.slice(end + brackets);
    }
    return fixed
      .replace(/[ \t]+([.,;!?])/g, "$1")
      .replace(/[ \t]{2,}/g, " ")
      .trimEnd();
  }
  return unit.raw;
}

export async function reviewClaims(
  ctx: EditorialContext,
  runtime: ArticleRuntime,
) {
  let markdown = ctx.draft.markdown;
  const { units, overflow } = reviewableClaims(
    markdown,
    ctx.input.market.language,
  );
  const claims: EditorialClaim[] = [],
    issues: EditorialIssue[] = [],
    fixes: string[] = [];
  if (overflow)
    issues.push({
      severity: "warning",
      code: "claim_limit",
      message: `${overflow} additional claims exceed the 60-claim review limit.`,
    });
  const edits: { start: number; end: number; text: string }[] = [];
  for (const unit of units) {
    const result = await review(unit, ctx, runtime);
    claims.push(result.claim);
    issues.push(...result.issues);
    if (result.issues.some((i) => i.severity === "block")) continue;
    const changed = citationEdit(
      unit,
      result.claim.verdict,
      result.best,
      ctx.input.internalLinks,
      ctx.input.target,
    );
    if (changed === unit.raw) continue;
    edits.push({
      start: unit.start,
      end: unit.start + unit.raw.length,
      text: changed,
    });
    fixes.push(
      `${result.claim.verdict === "supported" ? "Corrected the citation for" : "Removed an unsupported citation from"} “${unit.text.slice(0, 160)}”.`,
    );
  }
  if (claims.length && claims.every((c) => c.verdict === "unjudged"))
    throw new ArticleModelError(
      "No checkable claim could be reviewed. Check the judge configuration and retry.",
    );
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start))
    markdown = markdown.slice(0, start) + text + markdown.slice(end);
  return { issues, claims, fixes, draft: { ...ctx.draft, markdown } };
}
