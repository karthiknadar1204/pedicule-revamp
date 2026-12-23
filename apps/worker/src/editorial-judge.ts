import { z } from "zod";
import {
  articleBody,
  type ArticleBody,
  type EditorialEvidence,
  type WritingTask,
} from "@repo/contracts";
import type { Intelligence } from "./intelligence";
import { articleModel } from "./article-request";

type Row = { location: string; statement: string; facts: number[] };
const result = z.object({
  judgments: z.array(
    z.object({
      id: z.int(),
      verdict: z.enum([
        "supported",
        "advice",
        "unsupported",
        "contradicted",
        "uncertain",
      ]),
      firstParty: z.boolean(),
      factIds: z.array(z.int()),
      confidence: z.number(),
      reason: z.string(),
    }),
  ),
});
const rubric = z.object({
  summary: z.string(),
  problems: z.array(
    z.object({
      aspect: z.enum([
        "factual accuracy",
        "contradiction",
        "missing context",
        "intent",
        "originality",
        "coverage",
        "voice",
        "language",
        "usefulness",
        "repetition",
      ]),
      location: z.string(),
      reason: z.string(),
      fix: z.string(),
    }),
  ),
});
function repairs(count: number, sources: number) {
  return z.object({
    title: z.string().nullable(),
    description: z.string().nullable(),
    introduction: z.string().nullable(),
    sections: z
      .array(
        z.object({
          index: z.int().min(1).max(count),
          heading: z.string().min(4).max(140),
          paragraphs: z.array(z.string().min(20).max(1500)).min(1).max(5),
          factIds: z.array(z.int().min(1).max(sources)).min(1).max(8),
          linkIds: z.array(z.int()),
        }),
      )
      .max(count),
  });
}
function sentences(article: ArticleBody, language: string) {
  let locale: string | undefined;
  try {
    locale = Intl.getCanonicalLocales(language)[0];
  } catch {
    locale = undefined;
  }
  const segmenter = new Intl.Segmenter(locale, { granularity: "sentence" });
  const rows: Row[] = [];
  function add(location: string, text: string, facts: number[]) {
    for (const part of segmenter.segment(text))
      if (part.segment.trim())
        rows.push({ location, statement: part.segment.trim(), facts });
  }
  const facts = [...new Set(article.sections.flatMap((s) => s.factIds))];
  add("Title", article.title, facts);
  add("Description", article.description, facts);
  add("Introduction", article.introduction, facts);
  article.sections.forEach((s, i) => {
    add("Heading " + (i + 1), s.heading, s.factIds);
    s.paragraphs.forEach((p, j) =>
      add("Section " + (i + 1) + ", paragraph " + (j + 1), p, s.factIds),
    );
  });
  return rows;
}
function references(task: WritingTask) {
  const sheet = task.brief.research!;
  return sheet.facts.map((f, i) => {
    const source = sheet.sources.find((s) => s.url === f.url);
    return {
      id: i + 1,
      owned: source?.kind === "owned",
      url: source?.finalUrl ?? f.url,
      quote: f.quote,
      kind: f.kind,
    };
  });
}
function context(task: WritingTask) {
  const { brief, company, language } = task;
  const study = brief.research?.details;
  const strategy = study?.plan ?? task.plan;
  return {
    company,
    language,
    topic: brief.topic.title,
    readerQuestions: brief.topic.questions.slice(0, 5).map((q) => q.text),
    action: brief.topic.action,
    plan: strategy,
    gaps: study?.gaps,
    coverage: study?.coverage.slice(0, 8).map((page) => ({
      title: page.title,
      headings: page.headings.slice(0, 10),
    })),
    page: study?.pageText,
    voice: study?.plan?.voice,
  };
}
export async function judgeArticle(
  ai: Intelligence,
  task: WritingTask,
  article: ArticleBody,
): Promise<EditorialEvidence> {
  const facts = references(task);
  const rows = sentences(article, task.language);
  const claims: EditorialEvidence["claims"] = [];
  const findings: string[] = [];
  const quality = await ai.ask({
    stage: "editorial_quality",
    schema: rubric,
    maxTokens: 2100,
    instructions: `Read the entire draft as a demanding independent editor. Review factual consistency, conflicting claims including implicit or passive ones, reader intent, usefulness, evidence, new information compared with supplied competing coverage, repetitions, voice, language and the page context. A page improvement is a passage within a page, not a standalone guide. Do not demand unrelated sections. Distinguish honest recommendations from unsupported promises. Block wrong customer capabilities or instructions, prices, privacy, guarantees, material omissions, generic filler, or contradictions anywhere in the draft. Each problem must be specific, material and actionable, with an exact location. Do not invent problems or infer coverage for sites not supplied. If it meets the standard, return an empty problems array. Summarize the actual contribution in one short sentence.`,
    input: { ...context(task), article, facts },
  });
  for (const p of quality.problems)
    findings.push(
      p.location + " · " + p.aspect + " · " + p.reason + " " + p.fix,
    );
  for (let offset = 0; offset < rows.length; offset += 20) {
    const batch = rows
      .slice(offset, offset + 20)
      .map((r, i) => ({ ...r, id: i + offset + 1 }));
    const output = await ai.ask({
      stage: "editorial_claims",
      schema: result,
      maxTokens: 4600,
      instructions: `Audit each numbered sentence against exact quoted evidence. Return exactly one judgment per supplied id. Examine all clauses, implied subjects, paraphrases, pronouns, negation, conditions, scope, prices, operations, retention and guarantees. Compare to the entire draft for contradictions. A single unsupported factual clause makes the sentence unsupported. Do not treat its presence elsewhere in the draft as evidence. "advice" is only for nonfactual editorial suggestions, neutral headings, questions or original reasoning that makes no factual promises. A recommendation implying that a product can do something is a factual claim. Use "supported" only when quotes with ids in that sentence's facts directly establish it. Give the supporting factIds, otherwise return an empty list. Set firstParty true for claims about the customer's actual offering or policies. Only owned sources can support these. Reject ambiguous competitor attribution, different units, changed qualifiers, and invented results. Prefer uncertain when in doubt. Give confidence 0 to 1 and a short reason.`,
      input: { company: task.company, article, facts, sentences: batch },
    });
    const byId = new Map(output.judgments.map((v) => [v.id, v]));
    if (output.judgments.length !== batch.length || byId.size !== batch.length)
      throw new Error("Incomplete editorial judgments.");
    for (const row of batch) {
      const judgment = byId.get(row.id);
      if (!judgment) throw new Error("Sentence left unchecked.");
      const sources = judgment.factIds.flatMap((id) =>
        row.facts.includes(id) && facts[id - 1] ? [facts[id - 1]!] : [],
      );
      const valid =
        judgment.verdict === "advice"
          ? !judgment.firstParty
          : judgment.verdict === "supported" &&
            sources.length > 0 &&
            sources.length === judgment.factIds.length &&
            (!judgment.firstParty || sources.some((f) => f.owned));
      const uncertain = judgment.confidence < 0.75 || judgment.confidence > 1;
      const verdict =
        uncertain ||
        (!valid &&
          (judgment.verdict === "supported" || judgment.verdict === "advice"))
          ? "uncertain"
          : judgment.verdict;
      if (!valid || uncertain)
        findings.push(
          row.location +
            " · " +
            verdict +
            " · " +
            row.statement +
            " — " +
            judgment.reason,
        );
      claims.push({
        location: row.location,
        statement: row.statement,
        verdict,
        reason: judgment.reason,
        confidence: judgment.confidence,
        sources: sources.map(({ url, quote }) => ({ url, quote })),
      });
    }
  }
  return { model: articleModel, claims, summary: quality.summary, findings };
}
export async function repairArticle(
  ai: Intelligence,
  task: WritingTask,
  article: ArticleBody,
  issues: string[],
) {
  const facts = references(task);
  const patch = await ai.ask({
    stage: "repair_sections",
    schema: repairs(article.sections.length, facts.length),
    maxTokens: 4600,
    instructions: `Make the smallest correction to the supplied draft. Do not restructure the article or add sections. For unsupported statements remove only the offending sentence or replace it with a supported one. Keep the original examples and all other sentences unchanged. Only the existing article is proposed copy. Correct the listed problems using only supplied evidence. Return null for unchanged metadata and introduction. Return replacements only for affected sections by one-based index with complete heading, paragraphs, factIds and linkIds. Preserve each unaffected passage, intent, author's voice and supported details. Replace unsupported claims with useful, accurate content. Resolve contradictions from evidence or remove the unsupported assertion. No invented policies, client controls, features, prices, measurements, links or attribution. Only owned evidence supports customer facts. Do not copy source prose. Respect the language, target page and intended length. Never include raw markup or URLs. Keep titles within 8 to 90 characters, descriptions 30 to 180, introductions 40 to 1200, paragraphs 20 to 1500, at least 120 words total. Each section needs 1 to 8 distinct supplied, relevant fact IDs and at most three original link IDs. Use at least two separate sources overall. Do not attach unrelated citations. Leave the problem unresolved if it cannot be repaired faithfully.`,
    input: {
      company: task.company,
      language: task.language,
      existingPage: task.brief.research?.details?.pageText,
      article,
      facts,
      issues,
    },
  });
  const next = structuredClone(article);
  for (const key of ["title", "description", "introduction"] as const)
    if (patch[key] !== null) next[key] = patch[key];
  const changed = new Set<number>();
  for (const { index, ...section } of patch.sections) {
    const before = article.sections[index - 1];
    if (
      !before ||
      changed.has(index) ||
      section.linkIds.some((id) => !before.linkIds.includes(id)) ||
      section.factIds.some((id) => !facts[id - 1])
    )
      return null;
    next.sections[index - 1] = section;
    changed.add(index);
  }
  const parsed = articleBody.safeParse(next);
  if (!parsed.success || JSON.stringify(next) === JSON.stringify(article))
    return null;
  return parsed.data;
}
