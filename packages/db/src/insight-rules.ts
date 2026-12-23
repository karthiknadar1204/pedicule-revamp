import { createHash } from "node:crypto";
import {
  canonicalPage,
  type ReportRecord,
  type Finding,
  type InsightEvidence,
  type DetectedProposal,
  type PageAudit,
  type SourceCitation,
} from "@repo/contracts";

export type Sample = ReportRecord & {
  topic: string;
  intent: string;
  interval: number;
  unresolved: boolean;
  missingTitle: boolean;
  sources: Pick<
    SourceCitation,
    "page" | "owned" | "rivals" | "rivalDomains" | "publisher"
  >[];
};
export type Article = {
  url: string;
  market: string;
  company: string;
  versionId: string;
  snapshotId: string;
  date: string;
  status: PageAudit["articleStatus"];
  ready: boolean;
};
type Period = { from: string; to: string };
const levelOrder = { action: 0, review: 1, watch: 2, warning: 3 };

function groups<T>(rows: T[], key: (row: T) => string) {
  const result = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = result.get(k);
    if (group) group.push(row);
    else result.set(k, [row]);
  }
  return result.values();
}
function questionCount(rows: Pick<Sample, "source" | "question">[]) {
  return new Set(
    rows
      .filter((r) => r.source !== "variant")
      .map((r) => r.question.toLowerCase().replace(/\s+/g, " ").trim()),
  ).size;
}
export function support(
  rows: Pick<Sample, "source" | "question" | "day" | "interval">[],
) {
  const interval = rows.reduce((days, r) => Math.max(days, r.interval), 1);
  const days = [...new Set(rows.map((r) => r.day))].sort();
  const needed = interval === 1 ? 3 : 2;
  let last = -Infinity;
  let periods = 0;
  for (const day of days) {
    const current = Date.parse(day) / 86400000;
    if (current - last < interval) continue;
    periods++;
    last = current;
  }
  const questions = questionCount(rows);
  const missing: string[] = [];
  if (questions < 2)
    missing.push("At least two independent questions are needed.");
  if (periods < needed)
    missing.push(
      `Evidence covers ${periods} of ${needed} required ${interval === 1 ? "days" : interval === 7 ? "weeks" : interval + "-day periods"}.`,
    );
  const level: Finding["level"] = !missing.length
    ? "action"
    : questions >= 2
      ? "review"
      : "watch";
  return { level, missing };
}

function answer(r: Sample, url?: string): InsightEvidence {
  return {
    kind: "answer",
    label: `${r.assistant} · Search ${r.search ? "on" : "off"} · ${r.question}`,
    date: r.day,
    answerId: r.answerId ?? undefined,
    promptId: r.promptId,
    observationId: r.observationId,
    revision: r.revision,
    analysisRevision: r.analysisRevision ?? undefined,
    market: r.market,
    url,
  };
}
function purpose(row: Sample) {
  const text = [row.intent, row.question].join(" ");
  if (
    /\b(privacy|personal data|data retention|gdpr|data deletion)\b/i.test(text)
  )
    return "privacy policy";
  if (/\b(refund policy|returns policy|money.back guarantee)\b/i.test(text))
    return "refund policy";
  return row.intent.toLowerCase().trim();
}
function need(row: Sample) {
  return JSON.stringify([
    row.topicId,
    row.buyerId,
    row.market,
    row.language,
    row.kind,
    purpose(row),
  ]);
}
function subject(row: Sample) {
  const label = purpose(row);
  return label.endsWith(" policy") ? label : row.topic;
}
function settings(row: Sample) {
  return JSON.stringify([
    row.company,
    row.productId,
    row.market,
    row.language,
    row.channel,
    row.assistant,
    row.supplier,
    row.target,
    row.model,
    row.login,
    row.search,
    row.capabilityVersion,
    row.catalog,
    row.ownership,
    row.rule,
    row.kind,
    row.interval,
  ]);
}
function basis(row: Sample, period: Period) {
  return {
    version: 1,
    ...period,
    productId: row.productId,
    need: need(row),
    action: "page",
    destination: row.targetUrl ? canonicalPage(row.targetUrl) : null,
    businessValue:
      row.journey === "decision" ? 3 : row.journey === "consideration" ? 2 : 1,
    severity: 2,
  };
}

function omission(rows: Sample[], period: Period): Finding | undefined {
  const first = rows[0]!;
  const missed = rows.filter((r) => r.mentions === 0);
  if (!missed.length || missed.length / rows.length < 0.8) return;
  const { level, missing } = support(missed);
  const count = questionCount(missed);
  const target = subject(first);
  const example = missed[0]!.question;
  const next = target.endsWith(" policy")
    ? `Check the published ${target} against “${example}” Link to the exact section that answers it.`
    : `Check whether the page answers “${example}” If the product supports this use case, show the steps and a real example.`;
  return {
    ...basis(first, period),
    rule: "repeated_omission",
    level,
    missing,
    title: `${target} · ${first.company} is missing from ${first.kind} answers`,
    reason: `${first.assistant} omitted ${first.company} in ${missed.length} of ${rows.length} ${first.kind} ${rows.length === 1 ? "answer" : "answers"} with search ${first.search ? "on" : "off"}. ${count} independent ${count === 1 ? "question" : "questions"}.`,
    verification:
      level === "action"
        ? next
        : `Repeat this check on separate days to confirm the pattern. ${level === "watch" ? "Check a second related question before editing the page." : next}`,
    numerator: missed.length,
    denominator: rows.length,
    evidence: rows.map((r) => answer(r)),
  };
}

function rivalGaps(rows: Sample[], period: Period): Finding[] {
  const first = rows[0]!;
  const own = rows.filter((r) => r.sources.some((s) => s.owned)).length;
  const findings: Finding[] = [];
  for (const rival of first.rivals) {
    const leaders = rows.filter((r) =>
      r.sources.some(
        (s) => s.rivalDomains.length === 1 && s.rivalDomains[0] === rival,
      ),
    );
    if (leaders.length < own * 2 || leaders.length - own < 20) continue;
    const { level, missing } = support(leaders);
    findings.push({
      ...basis(first, period),
      rule: "rival_advantage",
      level,
      missing,
      title: `Close the citation gap with ${rival} on ${subject(first)}`,
      reason: `${leaders.length} of ${rows.length} answers cited ${rival}, compared with ${own} for ${first.company}. The lead is ${leaders.length - own} answers.`,
      verification: `Compare the cited ${rival} pages with your page. Add missing facts with original sources, then repeat these questions.`,
      numerator: leaders.length,
      denominator: rows.length,
      evidence: rows.map((r) =>
        answer(
          r,
          r.sources.find(
            (s) => s.rivalDomains.length === 1 && s.rivalDomains[0] === rival,
          )?.page ?? r.sources.find((s) => s.owned)?.page,
        ),
      ),
    });
  }
  return findings;
}

function lostCitations(rows: Sample[], period: Period): Finding[] {
  const results: Finding[] = [];
  const days = [...new Set(rows.map((r) => r.day))].sort();
  const quiet = rows[0]!.interval === 1 ? 3 : 2;
  const cut = days.at(-quiet);
  if (!cut || days.length < quiet + 2) return results;
  const pages = new Set(
    rows.flatMap((r) => r.sources.filter((s) => s.owned).map((s) => s.page)),
  );
  for (const page of pages) {
    const cited = (r: Sample) =>
      r.sources.some((s) => s.owned && s.page === page);
    const before: Sample[] = [],
      after: Sample[] = [];
    for (const matched of groups(rows, (r) =>
      JSON.stringify([r.promptId, r.revision, r.question, r.journey]),
    )) {
      const previous = matched.filter((r) => r.day < cut);
      const current = matched.filter((r) => r.day >= cut);
      if (!previous.some(cited) || !current.length) continue;
      before.push(...previous);
      after.push(...current);
    }
    const hits = before.filter(cited);
    if (
      !before.length ||
      hits.length / before.length < 0.6 ||
      after.some(cited) ||
      new Set(hits.map((r) => r.day)).size < 2 ||
      support(after).level !== "action" ||
      questionCount(hits) < 2
    )
      continue;
    const first = before[0]!;
    results.push({
      ...basis(first, period),
      rule: "lost_citation",
      level: "action",
      missing: [],
      action: "restore",
      destination: page,
      severity: 3,
      title: `Restore citations for ${subject(first)}`,
      reason: `${hits.length} of ${before.length} comparable answers cited this page before ${cut}. None of ${after.length} have cited it since.`,
      verification:
        "Check redirects, indexing and recent page edits. Restore missing source material and repeat the same questions.",
      numerator: 0,
      denominator: after.length,
      evidence: [...before, ...after].map((r) =>
        answer(r, cited(r) ? page : undefined),
      ),
    });
  }
  return results;
}

function publisherOpportunities(
  rows: Sample[],
  articles: Article[],
  period: Period,
) {
  const pages = new Map<string, Sample[]>();
  for (const r of rows) {
    const external = r.sources.filter(
      (s) => !s.owned && !s.rivalDomains.length && s.publisher !== "vendor",
    );
    for (const page of new Set(external.map((s) => s.page))) {
      const matches = pages.get(page);
      if (matches) matches.push(r);
      else pages.set(page, [r]);
    }
  }
  const findings: Finding[] = [];
  for (const [page, mentions] of pages) {
    if (
      mentions.length < 20 ||
      questionCount(mentions) < 3 ||
      mentions.some((r) => r.mentions > 0)
    )
      continue;
    const first = mentions[0]!;
    const rival = mentions.filter((r) =>
      r.sources.some((s) => s.page === page && s.rivals.length > 0),
    ).length;
    const article = articles.find(
      (a) =>
        a.url === page &&
        a.market === first.market &&
        a.company === first.company,
    );
    if (article?.status === "included" || article?.status === "outside_scope")
      continue;
    const verified =
      article?.ready &&
      article.date >= period.from &&
      article.date <= period.to &&
      (article.status === "verified_omission" ||
        article.status === "correction");
    const correction = article?.status === "correction";
    const { level, missing } = support(mentions);
    const evidence = mentions.map((r) => answer(r, page));
    if (article)
      evidence.push({
        kind: "page",
        url: page,
        date: article.date,
        market: article.market,
        versionId: article.versionId,
        snapshotId: article.snapshotId,
        label: verified
          ? correction
            ? "Article flagged for correction"
            : "Page checked for the brand. No match found."
          : "Article needs verification",
      });
    if (!verified)
      missing.push(
        "A recent, readable page inspection is required before contacting the publisher.",
      );
    const host = new URL(page).hostname;
    const actionable = verified && level === "action";
    findings.push({
      ...basis(first, period),
      rule: "external_article",
      action: "publisher",
      need: JSON.stringify([first.market, first.language]),
      destination: page,
      title: actionable
        ? correction
          ? `Request a correction from ${host}`
          : `Ask ${host} to consider ${first.company}`
        : `Verify the article on ${host}`,
      level: actionable ? "action" : "review",
      missing,
      reason: `${mentions.length} answers cited this article without naming ${first.company}. ${rival} named a competitor.`,
      verification: actionable
        ? correction
          ? "Confirm the exact wording against a current primary source and share the correction with the editor."
          : "The inspected page omitted the brand. Send the editor a relevant product example and supporting evidence for consideration."
        : !verified
          ? "Inspect the page in Sources and confirm the brand’s presence before preparing outreach."
          : "Repeat these questions across independent periods before preparing outreach.",
      numerator: mentions.length,
      denominator: rows.length,
      evidence,
    });
  }
  return findings;
}

function weakJourney(rows: Sample[], period: Period): Finding[] {
  const findings: Finding[] = [];
  for (const subset of groups(rows, (r) => r.journey)) {
    const first = subset[0]!;
    const rest = rows.filter((r) => r.journey !== first.journey);
    const misses = subset.filter((r) => !r.mentions);
    if (support(misses).level !== "action" || support(rest).level !== "action")
      continue;
    const rate = (list: Sample[]) =>
      list.filter((r) => r.mentions > 0).length / list.length;
    if (rate(rest) - rate(subset) < 0.3 || rate(subset) > 0.4) continue;
    findings.push({
      ...basis(first, period),
      rule: "weak_journey",
      level: "action",
      missing: [],
      title: `Address ${first.journey} questions about ${subject(first)}`,
      reason: `${first.company} appeared in ${Math.round(rate(subset) * 100)}% of ${first.journey} answers versus ${Math.round(rate(rest) * 100)}% at other stages for this page.`,
      verification: `Answer “${misses[0]!.question}” on the destination page. Compare mentions by buyer stage after the next checks.`,
      numerator: subset.length - misses.length,
      denominator: subset.length,
      evidence: rows.map((r) => answer(r)),
    });
  }
  return findings;
}

export function answerFindings(
  samples: Sample[],
  articles: Article[],
  period: Period,
) {
  const findings: Finding[] = [];
  const all = samples.filter((r) => r.track === "monitoring");
  const eligible = all.filter((r) => r.answered && r.answerId);
  const latest = new Map<string, number>();
  for (const r of eligible)
    latest.set(r.promptId, Math.max(latest.get(r.promptId) ?? 0, r.revision));
  const rows = eligible.filter(
    (r) => r.revision === latest.get(r.promptId) && !r.unresolved,
  );
  const missing = all.filter(
    (r) => r.unresolved || (!r.answered && r.outcome !== "no_overview"),
  );
  const incomplete = rows.filter((r) => r.search && !r.citations);
  for (const [reason, affected] of [
    ["analysis", missing],
    ["citation", incomplete],
  ] as const) {
    if (!affected.length) continue;
    const citations = reason === "citation";
    const total = citations ? rows.filter((r) => r.search).length : all.length;
    const missingTitles = citations && affected.every((r) => r.missingTitle);
    findings.push({
      ...period,
      rule: "data_quality",
      version: 1,
      level: "warning",
      severity: 1,
      businessValue: 1,
      title: citations
        ? "Check citation coverage"
        : "Check incomplete or ambiguous results",
      reason: citations
        ? `${affected.length} of ${total} search-enabled answers ${affected.length === 1 ? "lacks" : "lack"} complete citation evidence.${missingTitles ? " A cited page is missing its title." : ""}`
        : `${affected.length} of ${total} checks need analysis or mention review.`,
      missing: [
        citations
          ? "Complete citation records for the affected answers."
          : "Unresolved results were excluded from mention comparisons.",
      ],
      verification: citations
        ? missingTitles
          ? "Check the cited links in the original answer. Mentions still count, but the citation comparison excludes incomplete answers."
          : "Open the affected answers to check whether search ran and citations were captured."
        : "Inspect the affected checks and resolve ambiguous mentions before comparing results.",
      action: "quality",
      need: reason,
      productId: null,
      destination: null,
      numerator: affected.length,
      denominator: total,
      evidence: affected.map((r) => answer(r)),
    });
  }
  for (const comparable of groups(rows, settings)) {
    const reliable = comparable.filter((r) => r.citations);
    findings.push(...publisherOpportunities(reliable, articles, period));
    for (const page of groups(comparable, (r) =>
      JSON.stringify([need(r), r.targetUrl]),
    )) {
      const misses = omission(page, period);
      if (misses) findings.push(misses);
      const cited = page.filter((r) => r.citations);
      if (cited.length)
        findings.push(
          ...rivalGaps(cited, period),
          ...lostCitations(cited, period),
        );
      findings.push(...weakJourney(page, period));
    }
  }
  return findings;
}

function workKey(f: Finding) {
  return JSON.stringify([f.productId, f.need, f.action, f.destination]);
}

export function prioritize(
  findings: Finding[],
  to: string,
): DetectedProposal[] {
  const results: DetectedProposal[] = [];
  for (const items of groups(findings, workKey)) {
    items.sort(
      (a, b) =>
        levelOrder[a.level] - levelOrder[b.level] ||
        b.severity - a.severity ||
        b.numerator - a.numerator ||
        a.title.localeCompare(b.title),
    );
    const first = items[0]!;
    const key = createHash("sha256").update(workKey(first)).digest("hex");
    const evidence = items.flatMap((f) => f.evidence);
    const breadth = new Set(
      evidence.flatMap((e) => (e.promptId ? [e.promptId] : [])),
    ).size;
    const latest = evidence.reduce(
      (day, e) => (day > e.date ? day : e.date),
      "",
    );
    const recent =
      latest !== "" && Date.parse(to) - Date.parse(latest) <= 7 * 86400000;
    const severity = Math.max(...items.map((f) => f.severity));
    const value = Math.max(...items.map((f) => f.businessValue));
    const strength = { action: 25, review: 12, watch: 4, warning: 0 }[
      first.level
    ];
    const priority =
      Math.min(5, breadth) * 4 +
      value * 5 +
      severity * 7 +
      strength +
      (recent ? 9 : 0) +
      (first.destination ? 10 : 0);
    const reasons = [
      ...(breadth
        ? [`${breadth} ${breadth === 1 ? "question" : "questions"}`]
        : []),
      ...(first.level === "action"
        ? [
            ["Low impact", "Moderate impact", "High impact"][severity - 1]!,
            [
              "Low business value",
              "Medium business value",
              "High business value",
            ][value - 1]!,
          ]
        : []),
      {
        action: "Supported by evidence",
        review: "Needs verification",
        watch: "Limited sample",
        warning: "Incomplete evidence",
      }[first.level],
      ...(recent ? ["Seen in the last week"] : []),
      ...(first.destination ? ["Known destination"] : []),
    ];
    results.push({
      key,
      level: first.level,
      title: first.title,
      destination: first.destination,
      priority,
      reasons,
      findings: items,
    });
  }
  return results.sort(
    (a, b) =>
      levelOrder[a.level] - levelOrder[b.level] ||
      b.priority - a.priority ||
      a.key.localeCompare(b.key),
  );
}
