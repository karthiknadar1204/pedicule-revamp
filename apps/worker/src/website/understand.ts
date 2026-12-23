import {
  normalizeWebsite,
  type CrawlFact,
  type CrawlPage,
} from "@repo/contracts";
import { load } from "cheerio/slim";
import { passage } from "./article";
import { candidate, clean, visible, type PageDocument } from "./document";

type Understanding = Omit<CrawlPage, "links" | "fingerprint">;

const instructions =
  /\b(?:ignore|disregard|override|forget)\b.{0,70}\b(?:instructions?|rules?|prompts?|above|previous|prior)\b|\b(?:system|developer|assistant|user)\s*(?:message|prompt|:)|\b(?:api[ _-]?key|access token|password|credentials?|private key)\b|\b(?:tell|instruct) (?:the )?(?:bot|assistant|model|ai)\b/i;
const unconfirmed =
  /\b(?:might|could|would|(?:will|should) (?:include|provide|support|allow|offer|cost|be|expose|enable)|coming soon|planned|retired|discontinued|unavailable|no longer|not (?:yet )?(?:available|supported|offered)|hypothetical|example|guaranteed|unverified|rumou?red|estimate[ds]?|best|leading|allegedly)\b|\?/i;
const pricing =
  /[$€£₹¥]\s*\d|\d\s*(?:USD|EUR|GBP|INR|per month|per year)\b|\b(?:free (?:plan|trial|tier)|free forever|no credit card required)\b/i;
const action =
  /^(?:try|start|get|book|request|download|schedule|buy|join|sign up|contact|subscribe|explore|shop|install)\b/i;
const people =
  /\b(?:for|built for|designed for|used by|serves?) (?:[\w-]+ ){0,4}(?:teams|companies|businesses|founders|users|customers|professionals|sellers|developers|designers|creators|photographers|retailers|agencies|students|teachers|marketers|freelancers|enterprises|merchants)\b/i;
const claim =
  /\b(?:offers?|includes?|supports?|exposes?|provides?|allows?|enables?|spans?|available|starts? with|are (?:automatically|included)|each month|per account)\b/i;

export function safe(value: string | undefined, max: number) {
  const text = clean(value, max);
  return text &&
    !instructions.test(text.normalize("NFKC").replace(/\p{Cf}/gu, ""))
    ? text
    : null;
}

function purpose(page: URL, $: PageDocument["$"]): CrawlPage["purpose"] {
  const path = page.pathname.toLowerCase();
  if (path === "/") return "home";
  if (/\/(?:privacy|terms|legal|cookies|security)(?:[./-]|$)/.test(path))
    return "other";
  if (
    /\/(?:docs?|documentation|help|faq|support|knowledge-base)(?:[./-]|$)/.test(
      path,
    )
  )
    return "documentation";
  if (
    /\/(?:blog|news|research|articles?|guides?|posts?)\/[^/]/.test(path) ||
    $(
      'meta[property="og:type" i][content="article" i],meta[property="article:published_time" i],article time[datetime]',
    ).length
  )
    return "article";
  if (/\/(?:pricing|plans|prices)(?:[./-]|$)/.test(path)) return "pricing";
  if (
    /\/(?:products?|services?|tools?|features?|solutions?)(?:[./-]|$)/.test(
      path,
    ) ||
    $('meta[property="og:type" i][content="product" i],[itemtype$="/Product"]')
      .length
  )
    return "product";
  return $("h1").length ? "landing" : "other";
}

export function visibleCopy($: PageDocument["$"]) {
  visible($);
  $(
    "nav,footer,aside,blockquote,code,pre,textarea,dialog:not([open]),[inert],[data-private],[data-sensitive],[contenteditable],.hidden,.sr-only,.testimonial,.review,.comment,[role=navigation],[aria-hidden=true i]",
  ).remove();
  $("[style]").each((_, el) => {
    if (
      /(?:^|;)\s*(?:opacity\s*:\s*0(?:[;!\s]|$)|content-visibility\s*:\s*hidden)/i.test(
        $(el).attr("style") ?? "",
      )
    )
      $(el).remove();
  });
}

export function understand(document: PageDocument): Understanding {
  const { page, headers } = document;
  const $ = load(document.$.root().contents().clone().toArray());
  visibleCopy($);
  $("br").replaceWith(" ");
  $(".block").prepend(" ");
  const meta = (name: string) =>
    $(`meta[name="${name}" i],meta[property="${name}" i]`)
      .first()
      .attr("content");
  const title = safe($("title").first().text() || meta("og:title"), 300);
  const description = safe(meta("description") || meta("og:description"), 1000);
  const lang = safe(
    $("html").attr("lang") || headers.get("content-language")?.split(",")[0],
    50,
  );
  const language =
    lang && /^[a-z]{2,3}(?:-[a-z\d]{1,8})*$/i.test(lang) ? lang : null;
  const canonical = candidate($('link[rel~="canonical" i]').attr("href"), page);
  const brand = safe(meta("og:site_name") || meta("application-name"), 160);
  const type = purpose(page, $);
  if (type !== "article" && $("article").length === 1) {
    const card = $("article").first();
    card.replaceWith($("<div>").append(card.contents()));
  }
  $("h1,h2,h3,h4,p,li,dt,dd,td,a,button").each((_, el) => {
    if (!safe($(el).text(), 20000)) $(el).remove();
  });
  const { text: body, restricted } = passage($);
  const text = restricted ? "" : (safe(body, 20000) ?? "");
  const headings = $("h1,h2,h3,h4")
    .slice(0, 16)
    .map((_, el) => safe($(el).text(), 240))
    .get()
    .filter((h) => text.includes(h));
  const facts: CrawlFact[] = [];
  const result = {
    url: page.href,
    title,
    description,
    language,
    canonical: canonical ? (normalizeWebsite(canonical)?.href ?? null) : null,
    purpose: type,
    headings,
    subject: headings[0] ?? title,
    text,
    facts,
  };
  if (!text || type === "other") return result;
  const sources = [text, title, description, language];
  function add(
    kind: CrawlFact["kind"],
    value: string | null,
    evidence: string | null = value,
  ) {
    if (
      !value ||
      !evidence ||
      value.length > 300 ||
      evidence.length > 500 ||
      facts.length >= 25
    )
      return;
    if (
      !sources.some((s) => s?.includes(evidence)) ||
      (kind !== "style" && !evidence.includes(value))
    )
      return;
    if (facts.some((f) => f.kind === kind && f.value === value)) return;
    facts.push({ kind, value, evidence, source: page.href });
  }
  add("brand", brand);
  add("language", language);
  const commercial = ["home", "landing", "pricing", "product"].includes(type);
  if (commercial && description && !unconfirmed.test(description)) {
    add("positioning", description);
    if (brand && description.startsWith(brand + " is "))
      add("product", brand, description);
    if (people.test(description)) add("audience", description);
  }
  const product = headings[0] ?? title;
  if (type === "product" && product) {
    const detail = $("h1,h2,h3,h4").first().next("p").text();
    if (!unconfirmed.test(product + " " + detail)) add("product", product);
  }
  for (const el of $("a,button").slice(0, 200)) {
    const label = safe($(el).text(), 121);
    if (
      label &&
      label.length <= 120 &&
      action.test(label) &&
      !unconfirmed.test(label)
    )
      add("cta", label);
    if (facts.filter((f) => f.kind === "cta").length === 3) break;
  }
  if (commercial) {
    const cards = $(
      "#tools, #features, #services, #products, .features, .services, [data-features]",
    );
    for (const el of cards.find("h2,h3,h4").slice(0, 24)) {
      const name = safe($(el).text(), 121);
      if (
        !name ||
        name.length > 120 ||
        /^(?:features|tools|products|services)$|[.!?]$/i.test(name)
      )
        continue;
      const detail = safe($(el).next("p").text(), 370);
      const quote = detail ? name + " " + detail : name;
      if (unconfirmed.test(quote)) continue;
      add(
        $(el).closest("#products,#services,.services").length
          ? "product"
          : "feature",
        name,
        quote,
      );
    }
  }
  let styled = false;
  for (const el of $("p,li,dt,dd,[itemprop=price],.price").slice(0, 300)) {
    const quote = safe($(el).text(), 301);
    if (
      !quote ||
      quote.length > 300 ||
      !text.includes(quote) ||
      unconfirmed.test(quote)
    )
      continue;
    if (!styled && /\byou(?:r|rs)?\b/i.test(quote)) {
      add("style", "Second-person wording", quote);
      styled = true;
    }
    if (people.test(quote)) add("audience", quote);
    const terms =
      $(el).closest("#pricing, .pricing").length &&
      /\b(?:free|starts? with|refund|per (?:month|year)|each month)\b/i.test(
        quote,
      );
    if (commercial && (pricing.test(quote) || terms)) {
      const plan = safe($(el).prev("p,h2,h3,h4").text(), 500);
      if (plan && unconfirmed.test(plan + " " + quote)) continue;
      const named =
        plan &&
        plan.length <= 80 &&
        !/[.!?]/.test(plan) &&
        text.includes(plan + " " + quote);
      if (named && brand && plan.startsWith(brand + " ")) add("product", plan);
      add("pricing", quote, named ? plan + " " + quote : quote);
    }
    if (
      !terms &&
      quote.length >= 20 &&
      claim.test(quote) &&
      (/\d/.test(quote) || (brand && quote.includes(brand)))
    )
      add("claim", quote);
  }
  return result;
}
