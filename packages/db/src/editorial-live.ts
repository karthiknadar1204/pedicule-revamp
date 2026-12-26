import { createHash } from "node:crypto";
import { isIP } from "node:net";
import {
  safeUrl,
  type ArticleDraft,
  type EditorialClaim,
  type EditorialIssue,
  type EvidenceRead,
  type EvidenceSheet,
} from "@repo/contracts";
import { belongsTo } from "./article-evidence-sources";
import type { ArticleRuntime } from "./article-runtime";
import { synchronizeArticle } from "./editorial-checks";
import type { EditorialContext } from "./editorial-context";

type Passage = { id: string; quote: string };
type PageCheck = { url: string; passages: Passage[][] };
function address(url: string) {
  return url.replaceAll("(", "%28").replaceAll(")", "%29").split("#", 1)[0]!;
}

export function citationChecks(
  sheet: Pick<EvidenceSheet, "site" | "facts" | "sources">,
  citations: ArticleDraft["citations"],
  claims: EditorialClaim[],
) {
  const checks = new Map<string, PageCheck>();
  function page(raw: string) {
    const url = address(raw);
    const current = checks.get(url) ?? { url, passages: [] };
    checks.set(url, current);
    return current;
  }
  const urls = new Set(sheet.sources.map((s) => address(s.url)));
  const facts = new Map(
    sheet.facts.filter((f) => urls.has(address(f.url))).map((f) => [f.id, f]),
  );
  for (const link of citations) page(link.url);
  for (const claim of claims) {
    if (claim.verdict !== "supported" && claim.verdict !== "weak") continue;
    for (const id of claim.factIds) {
      const fact = facts.get(id);
      const owner = sheet.site.pages.find((p) => "S" + p.n === id);
      const url = fact?.url ?? owner?.url;
      const quote = fact?.quote ?? owner?.says.find((q) => q === claim.quote);
      if (!url || !quote) continue;
      const { passages } = page(url);
      if (
        !passages.some(
          (group) => group[0]?.id === id && group[0].quote === quote,
        )
      )
        passages.push([{ id, quote }]);
    }
  }
  for (const link of citations) {
    const { passages } = page(link.url);
    if (
      link.internal ||
      passages.some((group) => group.some((p) => link.factIds.includes(p.id)))
    )
      continue;
    const choices = link.factIds.flatMap((id) => {
      const fact = facts.get(id);
      return fact && address(fact.url) === address(link.url)
        ? [{ id, quote: fact.quote }]
        : [];
    });
    if (choices.length) passages.push(choices);
  }
  return [...checks.values()];
}

function normalize(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200B\uFEFF\u00AD]/g, "")
    .replace(/(?:^|\s)#{1,6}\s+|(?:^|\n)[ \t]*[-*+]\s+|[|·]/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/(?<=\p{Sc})\s+(?=\d)|(?<=\d)\s+(?=%)/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}
function retained(body: string, passage: Passage) {
  const quote = normalize(passage.quote).replace(/[.!?。]+$/u, "");
  if (!quote) return false;
  let index = body.indexOf(quote);
  while (index !== -1) {
    const end = index + quote.length;
    const prefix = body.slice(Math.max(0, index - 2), index),
      suffix = body.slice(end, end + 2);
    const startsInsideNumber =
      /^\p{Nd}/u.test(quote) && /\p{Nd}[.,]?$/u.test(prefix);
    const endsInsideNumber =
      /\p{Nd}$/u.test(quote) && /^(?:[.,]?\p{Nd}|%)/u.test(suffix);
    const partialWord =
      /[\p{Script=Latin}\p{Script=Cyrillic}]$/u.test(quote) &&
      /^[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(suffix) &&
      passage.quote.length < 600;
    if (!startsInsideNumber && !endsInsideNumber && !partialWord) return true;
    index = body.indexOf(quote, index + 1);
  }
  return false;
}

export function inspectSource(
  { url, passages }: PageCheck,
  read: EvidenceRead,
  domain: string,
): EditorialIssue[] {
  if (!read.ok) {
    const { reason, why } = read.unread;
    const broken =
      reason === "private" ||
      reason === "invalid-url" ||
      /^HTTP (400|404|410|451)$/.test(why);
    const missing =
      passages.length > 0 && (reason === "too-short" || reason === "not-html");
    return [
      {
        code: broken
          ? "broken_link"
          : missing
            ? "source_changed"
            : "source_unavailable",
        severity: broken || missing ? "block" : "warning",
        passage: url,
        message:
          (broken
            ? "Replace or remove the broken link. "
            : missing
              ? "The page no longer provides readable evidence. "
              : "The live page could not be confirmed. ") + why,
        factIds: passages.flat().map((p) => p.id),
      },
    ];
  }
  if (
    belongsTo(new URL(url).hostname, domain) &&
    !belongsTo(new URL(read.page.url).hostname, domain)
  ) {
    return [
      {
        code: "broken_link",
        severity: "block",
        passage: url,
        message:
          "The internal link redirects away from the project website. Verify its destination.",
      },
    ];
  }
  const body = normalize(read.page.text);
  const missing = passages.filter(
    (group) => !group.some((p) => retained(body, p)),
  );
  if (!missing.length) return [];
  return [
    {
      code: "source_changed",
      severity: "block",
      passage: url,
      factIds: [...new Set(missing.flat().map((p) => p.id))],
      message:
        "The live source no longer contains the saved supporting quotation. Remove the affected claim or cite current evidence.",
    },
  ];
}

export async function liveEvidence(
  ctx: EditorialContext,
  runtime: ArticleRuntime,
  claims: EditorialClaim[],
): Promise<EditorialIssue[]> {
  const issues: EditorialIssue[] = [];
  const pages = citationChecks(
    ctx.evidence,
    synchronizeArticle(ctx).citations,
    claims,
  );
  for (const page of pages) {
    const { url } = page;
    const target = safeUrl(url) && URL.parse(url);
    if (
      !target ||
      target.port ||
      target.href.length > 2048 ||
      isIP(target.hostname.replace(/^\[|\]$/g, "")) ||
      !target.hostname.includes(".") ||
      /(?:^|\.)(?:localhost|local|lan|internal|home\.arpa)\.?$/i.test(
        target.hostname,
      )
    ) {
      issues.push({
        code: "broken_link",
        severity: "block",
        passage: url,
        message: "Use a public website address.",
      });
      continue;
    }
    const key =
      ctx.cacheKey +
      "-source-" +
      createHash("sha256").update(url).digest("hex").slice(0, 20);
    const result = await runtime.read(key, url, ctx.input.market.language);
    issues.push(...inspectSource(page, result, ctx.input.profile.domain));
  }
  return issues;
}
