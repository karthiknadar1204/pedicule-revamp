import { topicTerms } from "./editorial-terms";
import { words } from "./editorial-similarity";
import { mentionsPrice, type ResearchFact } from "./research";
import { sourceDomain } from "./source-report";

const feature =
  /\b(?:supports?|offers?|provides?|includes?|lets?|allows?|enables?|automates?|integrates?|requires?|comes with|can (?:process|export|generate|edit|convert)|available|unlimited|automatically|batch|bulk|presets?)\b/i;
const measured =
  /%|\b(?:guarantee[sd]?|statistically|research shows|studies show|we (?:tested|measured|surveyed)|faster)\b|\b(?:improves?|increases?|boosts?|doubles?|triples?)\b.{0,36}\b(?:conversion|rate|sale|performance|speed|accuracy|revenue|traffic|ranking|engagement)s?\b/i;
const negated =
  /\b(?:not|never|no|cannot|unsupported|without|unavailable)\b|n['’]t\b/i;
const numbers = /\d+(?:[.,]\d+)*(?:%|\p{L}+)?/gu;
const generic =
  /^(?:also|use|support|provide|offer|include|let|allow|enable|app|product|service|software|our|there|available|feature|plan|cost|price|per|has|its|automate|integrate|choose|select|require|not)$/;

function pricingTerms(text: string) {
  const qualifiers =
    /\b(?:annual(?:ly)?|year(?:ly)?|month(?:ly)?|week(?:ly)?|daily|day|lifetime|per user|starting at|from|free|starter|pro|premium|plus|enterprise|business|basic|standard|team)\b|[$£€₹¥]/g;
  return (text.toLowerCase().match(qualifiers) ?? []).sort().join(" ");
}

export function inspectClaims(
  company: string,
  owned: Set<string>,
  facts: ResearchFact[],
) {
  const product = words(company).join(" ");
  const companyTerms = new Set(topicTerms(company));
  const evidence = facts.map((f) => ({
    ...f,
    owned: owned.has(f.url),
    publisher: sourceDomain(new URL(f.url).hostname).split(".")[0]!,
    terms: new Set(topicTerms(f.quote)),
    figures: new Set(f.quote.toLowerCase().match(numbers)),
  }));
  return (raw: string) => {
    const text = raw.normalize("NFKC").toLowerCase().replaceAll("*", "");
    const sentence = words(text).join(" ");
    const named =
      !!product &&
      raw.includes(company) &&
      (" " + sentence + " ").includes(" " + product + " ");
    const direct =
      (!!product &&
        sentence.startsWith(product + " ") &&
        !/^(?:for|in|on|and|with|or|to|from)\b/.test(
          sentence.slice(product.length + 1),
        )) ||
      /\b(?:our|this|the) (?:app|tool|platform|software|service|product) (?:can|will|is|has)\b/.test(
        sentence,
      );
    const price =
      mentionsPrice(text) ||
      /\b(?:costs?|charges?|dollars?|rupees?|for free|is free|free forever|no charge|per month|per year)\b/.test(
        text,
      );
    const quantitative = measured.test(text);
    const capability = direct || feature.test(text);
    const figures = text.match(numbers) ?? [];
    if (!price && !quantitative && !capability && !named && !figures.length)
      return null;

    const terms = new Set(
      topicTerms(text).filter((t) => !generic.test(t) && !companyTerms.has(t)),
    );
    const supported = evidence.some((e) => {
      if (!e.owned && (price || named || direct)) return false;
      if (
        !e.owned &&
        capability &&
        (e.kind !== "capability" || !terms.has(e.publisher))
      )
        return false;
      if (
        price &&
        (e.kind !== "price" || pricingTerms(e.quote) !== pricingTerms(text))
      )
        return false;
      if (quantitative && e.kind !== "statistic") return false;
      if (figures.some((n) => !e.figures.has(n))) return false;
      if (negated.test(text) !== negated.test(e.quote)) return false;
      const common = [...terms].filter((t) => e.terms.has(t)).length;
      if (price || capability || quantitative)
        return !!common && common === terms.size;
      if (figures.length) return common === terms.size;
      return common >= Math.min(2, terms.size) && common > 0;
    });
    if (supported) return null;
    if (price)
      return "Verify the price and billing terms against a cited pricing page.";
    if (quantitative || figures.length)
      return "Use a figure and context supported by a cited fact.";
    return "Check this product claim against the company’s own evidence.";
  };
}
