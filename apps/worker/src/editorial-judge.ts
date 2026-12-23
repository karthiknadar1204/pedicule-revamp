import { z } from "zod";
import {
  articleBody,
  editorialStatements,
  type ArticleBody,
  type EditorialEvidence,
  type WritingTask,
} from "@repo/contracts";
import type { Intelligence } from "./intelligence";
import { articleModel } from "./article-request";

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
  nonfactual: z.array(
    z.object({
      id: z.int(),
      kind: z.enum([
        "heading",
        "question",
        "illustration",
        "suggestion",
        "reasoning",
      ]),
      confidence: z.number(),
    }),
  ),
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
      excerpt: z.string(),
      material: z.boolean(),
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
  return {
    company,
    language,
    topic: brief.topic.title,
    readerQuestions: brief.topic.questions.slice(0, 5).map((q) => q.text),
    action: brief.topic.action,
    reader: study?.plan?.reader,
    passageToReplace: study?.plan?.passage,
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
  const rows = editorialStatements(article, task.language).map((row, i) => ({
    ...row,
    id: i + 1,
  }));
  const findings: string[] = [];
  const quality = await ai.ask({
    stage: "editorial_quality",
    schema: rubric,
    maxTokens: Math.min(8500, 2000 + rows.length * 32),
    instructions: `Review only the article. Treat the existing page and third-party coverage as background. Classify the numbered lines by communicative purpose, independently of citation availability. Return nonfactual entries only for neutral titles or questions, hypothetical illustrations, reasoning, and original reader suggestions (imperatives about what to compare, consider or try). Exclude any line with even one externally checkable statement: assertions about products, capabilities, instructions implying a specific tool feature, policies, pricing, evidence of results, factual comparisons, and claims disguised as advice. Err on the side of fact-checking. Use confidence 0–1. The fact checker separately validates all remaining lines. Evaluate the actual text in the author's language. For each problem quote a short continuous excerpt from the article and locate it precisely. Mark it material only when it would mislead the reader or substantially prevent them from completing their task. Distinguish editorial preferences from factual or structural defects. Evaluate whether the opening gives a direct answer, each section gives a useful concrete action or decision, specific examples add value beyond competing pages, the writing is natural, and material contradictions or unsupported product promises appear. Review a page edit in its existing context. An illustrative example is useful information in its own right. A reader checking a value does not imply a guarantee. Do not demand an entire guide or unrelated material in a page edit. Give actionable fixes for actual defects only. Return no problems when the draft meets those criteria. Summarize the contribution in one short sentence.`,
    input: {
      ...context(task),
      article: rows.map(({ id, location, statement }) => ({
        id,
        location,
        statement,
      })),
    },
  });
  const prose = rows
    .map((row) => row.statement)
    .join(" ")
    .replace(/\s+/gu, " ");
  for (const p of quality.problems) {
    if (!p.material) continue;
    if (
      !p.excerpt.trim() ||
      !prose.includes(p.excerpt.trim().replace(/\s+/gu, " "))
    ) {
      findings.push(
        "An editorial concern could not be located in the submitted copy. Recheck the draft.",
      );
      continue;
    }
    findings.push(
      p.location + " · " + p.aspect + " · " + p.reason + " " + p.fix,
    );
  }
  const descriptions = {
    heading: "Heading without a factual assertion.",
    question: "Question without a factual premise.",
    illustration: "Illustrative example.",
    reasoning: "Editorial reasoning.",
    suggestion: "Suggested action for the reader.",
  };
  const classified = new Map(quality.nonfactual.map((n) => [n.id, n]));
  const ordered = new Map<number, EditorialEvidence["claims"][number]>();
  const factual = rows.filter((row) => {
    const entry = classified.get(row.id);
    if (
      !entry ||
      entry.confidence < 0.9 ||
      entry.confidence > 1 ||
      /\p{N}/u.test(row.statement)
    )
      return true;
    ordered.set(row.id, {
      location: row.location,
      statement: row.statement,
      verdict: "advice",
      confidence: entry.confidence,
      reason: descriptions[entry.kind],
      sources: [],
    });
    return false;
  });
  for (let offset = 0; offset < factual.length; offset += 20) {
    const batch = factual.slice(offset, offset + 20);
    const output = await ai.ask({
      stage: "editorial_claims",
      schema: result,
      maxTokens: 4600,
      instructions: `Audit each numbered sentence, exactly once per id. Look for externally checkable assertions, including implied product capabilities, operations, promises, numerical or policy claims. Ordinary advice, suggested actions, hypothetical examples, original reasoning, neutral headings and questions with no factual premise need no citation. For those return verdict advice, firstParty false and no factIds. Evaluate confidence in that classification. For example, an instruction to compare two results is advice, while a claim that a service compares them automatically must be proved. Do not exempt product instructions or empirical assertions phrased as advice. For factual sentences check all clauses, context, paraphrases, pronouns, scope, negation, qualifications, numbers and possible contradictions. Even one false clause blocks the sentence. Use supported only if a supplied quote from that sentence's facts directly establishes every fact. Cite the minimum supporting factIds. Only owned sources support claims about the customer's own offering (firstParty true). Reject ambiguous attribution, changed units and invented results. Compare each claim independently against evidence even when the draft contradicts itself. Give a short reason and confidence 0 to 1.`,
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
          ? !judgment.firstParty && judgment.factIds.length === 0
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
      ordered.set(row.id, {
        location: row.location,
        statement: row.statement,
        verdict,
        reason: judgment.reason,
        confidence: judgment.confidence,
        sources: sources.map(({ url, quote }) => ({ url, quote })),
      });
    }
  }
  return {
    model: articleModel,
    claims: rows.map((row) => ordered.get(row.id)!),
    summary: quality.summary,
    findings,
  };
}
export async function repairArticle(
  ai: Intelligence,
  task: WritingTask,
  article: ArticleBody,
  issues: string[],
  unavailable: Set<string>,
) {
  const facts = references(task).filter((f) => !unavailable.has(f.url));
  const patch = await ai.ask({
    stage: "repair_sections",
    schema: repairs(article.sections.length, task.brief.research!.facts.length),
    maxTokens: 4600,
    instructions: `Make the smallest correction to the supplied draft. Do not restructure the article or add sections. For every unsupported or uncertain statement, remove the offending sentence or replace it with a supported one. Do not repeat a flagged sentence unchanged. Do not invent extra detail to replace a deleted statement. Keep the original examples and all other sentences unchanged. Only the existing article is proposed copy. Correct the listed problems using only supplied evidence. Return null for unchanged metadata and introduction. Return replacements only for affected sections by one-based index with complete heading, paragraphs, factIds and linkIds. Preserve each unaffected passage, intent, author's voice and supported details. Replace unsupported claims with useful, accurate content. Resolve contradictions from evidence or remove the unsupported assertion. No invented policies, client controls, features, prices, measurements, links or attribution. Only owned evidence supports customer facts. Do not copy source prose. Respect the language, target page and intended length. Never include raw markup or URLs. Keep titles within 8 to 90 characters, descriptions 30 to 180, introductions 40 to 1200, paragraphs 20 to 1500, at least 120 words total. Each section needs 1 to 8 distinct supplied, relevant fact IDs and at most three original link IDs. Use at least two separate sources overall. Do not attach unrelated citations. Leave the problem unresolved if it cannot be repaired faithfully.`,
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
      section.factIds.some((id) => !facts.some((f) => f.id === id))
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
