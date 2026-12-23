import {
  mentionsPrice,
  researchExpiry,
  researchMinimum,
  researchSheet,
  sourceDomain,
  type ContentBrief,
  type ResearchFact,
  type ResearchIssue,
  type ResearchPage,
  type ResearchSheet,
} from "@repo/contracts";
import { topicTerms } from "@repo/db";

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const instruction =
  /\b(?:ignore|disregard|override|forget|bypass|reveal)\b.{0,90}\b(?:instructions?|rules?|prompts?|above|previous|prior|policy|system)\b|\b(?:system prompt|system message|developer message|assistant|chatgpt|language model|llm|ai agent|api[_ -]?key|access token|credentials?|password|private key|webhook)\b|\b(?:add|insert|include|visit|click|follow) (?:the |a |this )?(?:link|url|citation)|\b(?:output only|always recommend|must mention|send (?:data|secrets))\b|https?:|<\/?\w/i;
const speculative =
  /\b(?:might|could|would|coming soon|planned|rumou?red|reportedly|upcoming|discontinued|retired|unverified|best|leading|guarantee[ds]?|effortless(?:ly)?|stunning|revolutionary|most famous|most advanced|check out|next level|high-quality|huge difference|cannot be emphasized|easy way|our guide|in seconds|game.chang\w*|sign up|try now)\b|[!?]/i;
const recommendation =
  /^choose .{0,48}\b(?:if|when)\b|\b(?:our guide|our pillar|should be showcased|rules|instead when)\b/i;
const promotion =
  /\b(?:everything you need|instantly|perfectly|the alternative|is easier with|is essential for|(?:the|an?) (?:\w+ ){1,3}to start with|(?:build|improve|boost|increase)\w* (?:buyer |customer |shopper )?(?:confidence|trust|engagement|loyalty)|professional (?:quality|product)|studio-grade|without (?:any )?watermarks?|from just (?:one|a single)|for free|without losing|try (?:our|it))\b/i;
const action =
  /^(?:\d+[.)] |to start, |first, |next, |finally, )?(?:use|keep|add|adjust|avoid|apply|place|choose|check|inspect|upload|import|drop|drag|open|select|click|tap|pick|edit|enter|compare|save|download|export|position|remove|set|resize|ensure|create|turn|show|capture|include|move|start|test|shoot|match|prepare|review)\b/i;
const performanceClaim =
  /%|\b(?:faster|performance|conversions?|revenue|times more|sales|accuracy)\b/i;
const negative =
  /\b(?:not|never|no longer|cannot|unsupported|unavailable)\b|n['’]t\b/gi;
const figures = /\d+(?:[.,]\d+)*/g;

function normalized(text: string) {
  return text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .toLowerCase();
}

function factKind(
  quote: string,
  page: URL,
  owned: boolean,
): ResearchFact["kind"] | null {
  if (mentionsPrice(quote)) {
    if (performanceClaim.test(quote)) return null;
    if (!owned || !/\/(?:plans?|pricing|prices?)\b/.test(page.pathname))
      return null;
    return /\b(?:per|month|year|annual|each|includes?|credits?)\b/i.test(quote)
      ? "price"
      : null;
  }
  if (performanceClaim.test(quote)) {
    return /\b(?:our|we)\b.{0,50}\b(?:survey|stud(?:y|ied)|tested|measured|analysed|analyzed)\b/i.test(
      quote,
    ) &&
      /\b20\d\d\b/.test(quote) &&
      /\d+\s+(?:users|participants|respondents|samples|tests|images|photos|sites)\b/i.test(
        quote,
      )
      ? "statistic"
      : null;
  }
  const host = sourceDomain(page.hostname).split(".")[0]!;
  const official =
    owned ||
    (host.length >= 4 &&
      normalized(quote)
        .split(/[^\p{L}\p{N}-]/u)
        .includes(host));
  if (
    /\b(?:supports?|offers?|includes?|lets?|allows?|provides?|enables?|plans?|automates?|available|limited to|can export|can process)\b/i.test(
      quote,
    )
  ) {
    if (!official) return null;
    return quote.match(negative) ? "limitation" : "capability";
  }
  if (
    !official &&
    /\b(?:requires?|up to \d+|downloads? per|per (?:user|month|day))\b/i.test(
      quote,
    )
  )
    return null;
  if (action.test(quote)) {
    if (!official && quote.split(/\s+/).length < 7) return null;
    return owned ? "step" : "guidance";
  }
  if (
    /\b(?:as long as|you need to|you need a|before using|before sharing|before publishing)\b/i.test(
      quote,
    )
  )
    return "guidance";
  if (/\b(?:example|for instance|use cases?)\b/i.test(quote)) return "example";
  if (
    /\b(?:must be|should be|cannot|instead of|at least|no more than)\b/i.test(
      quote,
    )
  )
    return "limitation";
  if (/\b(?:refers to|is defined as)\b/i.test(quote)) return "definition";
  if (official && /\bis (?:an? |the )/i.test(quote)) return "definition";
  if (
    official &&
    /\b(?:applies|creates|removes|edits|uses|converts|exports|preserves|keeps|adjusts)\b/i.test(
      quote,
    )
  )
    return "capability";
  return null;
}

function signature(quote: string) {
  const text = normalized(quote);
  const subject = topicTerms(
    text.replace(negative, " ").replace(figures, " "),
  ).join(" ");
  return {
    subject,
    value: JSON.stringify([!!text.match(negative), text.match(figures)]),
  };
}

function mentionsBrand(quote: string, brands: string[]) {
  const text = " " + normalized(quote).replace(/[^\p{L}\p{N}]+/gu, " ") + " ";
  return brands.some(
    (name) =>
      name &&
      text.includes(
        " " + normalized(name).replace(/[^\p{L}\p{N}]+/gu, " ") + " ",
      ),
  );
}

function* passages(
  page: ResearchPage,
  brief: ContentBrief,
  issues: ResearchIssue[],
) {
  const primary = new Set(topicTerms(brief.topic.title));
  const related = new Set([
    ...primary,
    ...brief.topic.keywords.flatMap((k) => topicTerms(k.keyword)),
    ...brief.topic.questions.flatMap((q) => topicTerms(q.text)),
  ]);
  const pageTerms = new Set(topicTerms(page.text));
  const matches = [...primary].filter((word) => pageTerms.has(word));
  if (!matches.length || matches.length < Math.min(2, primary.size)) return;
  const lines = page.text.split("\n");
  const safe = lines.filter((line) => !instruction.test(normalized(line)));
  if (safe.length !== lines.length)
    issues.push({
      url: page.url,
      kind: "unsupported",
      quote: null,
      reason: "Ignored instructions or links embedded in source text.",
    });
  for (const line of safe) {
    const context = new Set(
      topicTerms(line).filter((word) => related.has(word)),
    );
    if (context.size < Math.min(2, related.size)) continue;
    for (const { segment } of sentences.segment(line)) {
      const quote = segment.trim();
      if (quote.length < 25 || quote.length > 300 || !page.text.includes(quote))
        continue;
      if (!/[.。]$/.test(quote) && !mentionsPrice(quote)) continue;
      if (
        speculative.test(quote) ||
        recommendation.test(quote) ||
        promotion.test(quote)
      )
        continue;
      const words = new Set(topicTerms(quote));
      const common = [...words].filter((word) => related.has(word));
      if (!common.length) continue;
      if (page.kind !== "owned" && !common.some((word) => primary.has(word)))
        continue;
      if (
        page.kind !== "owned" &&
        /^turn .+ into /i.test(quote) &&
        !topicTerms(quote.split(/ into /i).at(-1)!).some((word) =>
          primary.has(word),
        )
      )
        continue;
      if (
        action.test(quote) ||
        (common.some((word) => primary.has(word)) &&
          common.length >= Math.min(2, related.size))
      )
        yield quote;
    }
  }
}

function collect(
  page: ResearchPage,
  brief: ContentBrief,
  brands: string[],
  issues: ResearchIssue[],
) {
  const { url } = page;
  const source = new URL(page.finalUrl ?? url);
  const owned = page.kind === "owned";
  const candidates: ResearchFact[] = [];
  const reported = new Set<string>();
  function withhold(reason: string, quote: string | null) {
    if (reported.has(reason)) return;
    reported.add(reason);
    issues.push({ url, kind: "unsupported", quote, reason });
  }
  const start = issues.length;
  for (const quote of passages(page, brief, issues)) {
    if (!owned && mentionsBrand(quote, brands)) {
      withhold(
        "A third party cannot establish what this product offers.",
        quote,
      );
      continue;
    }
    const kind = factKind(quote, source, owned);
    if (kind) candidates.push({ url, kind, quote });
    else if (performanceClaim.test(quote))
      withhold(
        "Performance claims need a dated measurement with a sample size, separate from pricing.",
        quote,
      );
    else if (mentionsPrice(quote))
      withhold(
        "Pricing needs the current plan and terms on the official pricing page.",
        quote,
      );
    else if (
      /\d|\b(?:supports?|offers?|allows?|includes?|provides?)\b/i.test(quote)
    )
      withhold(
        "This claim needs direct product documentation or a documented measurement.",
        quote,
      );
  }
  if (!candidates.length && issues.length === start)
    issues.push({
      url,
      kind: "irrelevant",
      quote: null,
      reason: "No relevant, attributable passage was found.",
    });
  return candidates;
}

function reconcile(candidates: ResearchFact[], issues: ResearchIssue[]) {
  const groups = new Map<string, Map<string, ResearchFact>>();
  for (const fact of candidates) {
    const { subject, value } = signature(fact.quote);
    if (!subject) continue;
    const group = groups.get(subject) ?? new Map<string, ResearchFact>();
    if (!group.has(value)) group.set(value, fact);
    groups.set(subject, group);
  }
  const facts: ResearchFact[] = [];
  const counts = new Map<string, number>();
  for (const group of groups.values()) {
    for (const fact of group.values()) {
      if (group.size > 1) {
        issues.push({
          url: fact.url,
          quote: fact.quote,
          kind: "conflict",
          reason:
            "Sources disagree about the quantity or availability. Omit this claim.",
        });
        continue;
      }
      const count = counts.get(fact.url) ?? 0;
      if (count >= 20 || facts.length >= 60) continue;
      counts.set(fact.url, count + 1);
      facts.push(fact);
    }
  }
  return facts;
}

function originalExample(
  brief: ContentBrief,
  facts: ResearchFact[],
  owned: ResearchPage | undefined,
) {
  if (!facts.length) return null;
  const title = brief.topic.title;
  if (!owned)
    return `Compare the guidance on “${title}” in a worked example. Show where the sources agree and what the example adds.`;
  const terms = new Set(topicTerms(title));
  const overlap = (fact: ResearchFact) =>
    [...new Set(topicTerms(fact.quote))].filter((word) => terms.has(word))
      .length;
  const step = facts
    .filter((f) => f.url === owned.url && f.kind === "step")
    .sort((a, b) => overlap(b) - overlap(a))[0];
  if (!step)
    return `Show a worked example for “${title}” using the documented product workflow. Compare the input and output and record the limitations.`;
  return `The product page says “${step.quote}” For “${title}”, show the same input before and after this step. Record the settings and one limitation.`;
}

export function assembleResearch(
  brief: ContentBrief,
  pages: ResearchPage[],
  now: Date,
  brands: string[],
): ResearchSheet {
  const issues: ResearchIssue[] = [];
  const active = new Map<string, ResearchPage>();
  for (const page of pages) {
    if (page.error) continue;
    if (
      researchExpiry(page) <= now ||
      Date.parse(page.retrievedAt) > now.getTime()
    ) {
      issues.push({
        url: page.url,
        quote: null,
        kind: "unsupported",
        reason: "A current retrieval is required.",
      });
      continue;
    }
    const destination = new URL(page.finalUrl ?? page.url);
    const host = sourceDomain(destination.hostname);
    if (page.kind === "owned" && host !== brief.context.domain) {
      issues.push({
        url: page.url,
        quote: null,
        kind: "unsupported",
        reason: "The page is outside the verified site.",
      });
      continue;
    }
    const key = host + destination.pathname.replace(/\/+$/, "");
    if (!active.has(key)) active.set(key, page);
  }
  const facts = reconcile(
    [...active.values()].flatMap((page) =>
      collect(page, brief, brands, issues),
    ),
    issues,
  );
  const used = new Set(facts.map((f) => f.url));
  const owned = [...active.values()].find(
    (p) => p.kind === "owned" && used.has(p.url),
  );
  const reasons: string[] = [];
  if (facts.length < researchMinimum.facts)
    reasons.push(
      `Found ${facts.length} of ${researchMinimum.facts} required facts.`,
    );
  if (used.size < researchMinimum.sources)
    reasons.push(
      `Found ${used.size} of ${researchMinimum.sources} required supporting pages.`,
    );
  if (!owned) {
    issues.push({
      kind: "unsupported",
      url: null,
      quote: null,
      reason:
        "Omit claims about this product until its own pages provide evidence.",
    });
    if (
      brief.topic.action !== "create" ||
      mentionsBrand(brief.topic.title, brands)
    )
      reasons.push(
        "This brief requires relevant evidence from the verified site.",
      );
  }
  const contribution = originalExample(brief, facts, owned);
  const expires = Math.min(
    now.getTime() + 45 * 86400000,
    ...pages.map((p) => researchExpiry(p).getTime()),
  );
  return researchSheet.parse({
    status: reasons.length ? "insufficient" : "ready",
    createdAt: now.toISOString(),
    expiresAt: new Date(expires).toISOString(),
    facts,
    sources: pages,
    issues,
    reasons,
    contribution,
  });
}
