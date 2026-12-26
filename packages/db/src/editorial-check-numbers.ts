import type { EditorialIssue } from "@repo/contracts";
import type { EditorialContext } from "./editorial-context";

export const inlineLink = /\[([^[\]\n]*)\]\(([^()\n]*)\)/gu;
export const inlineCode = /`+[^`\n]*`+/g;

export function proseLines(markdown: string) {
  let fence = "";
  const lines = markdown.split("\n").map((line) => {
    const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!delimiter) return fence ? "" : line;
    if (!fence) fence = delimiter[1]!;
    else if (delimiter[1]!.startsWith(fence) && !delimiter[2]!.trim())
      fence = "";
    return "";
  });
  return { lines, unclosed: !!fence };
}

export function editorialUnits(markdown: string, language: string) {
  const splitter = new Intl.Segmenter(language, { granularity: "sentence" });
  let section = "";
  const units: { raw: string; section: string; start: number }[] = [];
  let offset = 0;
  const { lines } = proseLines(markdown);
  for (const [i, line] of markdown.split("\n").entries()) {
    const base = offset;
    offset += line.length + 1;
    const text = lines[i]?.trim();
    if (!text || /^#\s/.test(text) || !/[^\s|:-]/.test(text)) continue;
    if (/^##\s/.test(text)) section = text.slice(3).trim();
    const parts = /^(?:\||#{2,6}\s|[-+*>]\s|\d+[.)]\s)/.test(text)
      ? [{ segment: line, index: 0 }]
      : splitter.segment(line);
    for (const { segment, index } of parts) {
      const raw = segment.trim();
      if (raw)
        units.push({
          raw,
          section,
          start: base + index + segment.indexOf(raw),
        });
    }
  }
  return units;
}

const codes: Record<string, string> = {
  USD: "$",
  US$: "$",
  EUR: "€",
  GBP: "£",
  INR: "₹",
  RS: "₹",
  THB: "฿",
  บาท: "฿",
  円: "¥",
  JPY: "¥",
  CNY: "¥",
  RMB: "¥",
  ILS: "₪",
  NIS: "₪",
  CAD: "C$",
  AUD: "A$",
};
const currency = String.raw`(?:US\$|[AC]\$|\p{Sc}|USD|EUR|GBP|INR|Rs|THB|JPY|CNY|RMB|ILS|NIS|CAD|AUD|บาท|円)`;
const scales = new Map([
  ["k", 3],
  ["K", 3],
  ["thousand", 3],
  ["million", 6],
  ["M", 6],
  ["mn", 6],
  ["billion", 9],
  ["bn", 9],
]);
const figure = String.raw`(?:(${currency})[ \t]?)?(\d+(?:\.\d+){0,3})(?!\.?\d)(?:[ \t]?(%|per[ \t]?cent\b|${currency}))?`;
const digits = /\p{Nd}/u;
function toDigit(ch: string) {
  const n = ch.codePointAt(0)!;
  let min = n;
  while (digits.test(String.fromCodePoint(min - 1))) min--;
  return String((n - min) % 10);
}
function normalize(text: string) {
  return text
    .normalize("NFKC")
    .replace(inlineCode, " ")
    .replace(inlineLink, "$1")
    .replace(/https?:\/\/[^\s)]+|&#(?:\d+|x[\da-f]+);|\[(?:f|s)?\d+\]/gi, " ")
    .replace(/\p{Nd}/gu, toDigit)
    .replace(/\b\d{4}-\d\d(?:-\d\d)?(?:T[\d:.]+Z?)?\b/g, " ")
    .replace(/(?<=\d)[,٬](?=\d{3}(?!\d))/g, "")
    .replace(/٫/g, ".")
    .replace(/٪/g, "%")
    .replace(
      /(?:this|our)\s+\d+[ -]words?\s+(?:guide|article|post|piece|read)\b/gi,
      " ",
    )
    .replace(
      /(?<![\d.])(\p{Sc})?(\d+(?:\.\d+)?) ?(billion|million|thousand|bn|mn|[kKmMB])(?![\p{L}\d])/gu,
      (whole, prefix: string | undefined, n: string, unit: string) => {
        const exponent =
          scales.get(unit) ?? (prefix ? (unit === "B" ? 9 : 6) : 0);
        if (!exponent) return whole;
        const [wholePart, decimals = ""] = n.split(".");
        return (
          (prefix ?? "") +
          wholePart +
          decimals.padEnd(exponent, "0").slice(0, exponent) +
          (decimals.length > exponent ? "." + decimals.slice(exponent) : "")
        );
      },
    );
}

export function editorialNumbers(text: string, language: string) {
  const value = normalize(text);
  const letters = /^(th|zh|ja|my|km|lo)\b/i.test(language)
    ? "a-z"
    : String.raw`\p{L}`;
  const matcher = new RegExp(
    String.raw`(?<![${letters}\d.])(?:v(\d+(?:\.\d+){1,3})|${figure})`,
    "giu",
  );
  const result = new Set<string>();
  for (const m of value.matchAll(matcher)) {
    if (m[1]) {
      result.add(m[1]);
      continue;
    }
    const amount = m[3]!;
    const sign = (m[2] || m[4])?.toUpperCase();
    if (!sign && (amount.length < 2 || /^(19|20)\d{2}$/.test(amount))) continue;
    if (!sign) result.add(amount);
    else if (sign === "%" || sign.startsWith("PER")) result.add(amount + "%");
    else result.add((codes[sign] ?? sign) + amount.replace(/\.0+$/, ""));
  }
  return [...result];
}
export function numberSupported(number: string, text: string) {
  const needle = editorialNumbers(number, "en")[0] ?? number;
  return editorialNumbers(text, "ja").includes(needle);
}

export function verifyNumbers(
  { draft, evidence, input }: EditorialContext,
  issues: EditorialIssue[],
  fixes: string[],
) {
  const { language } = input.market;
  const { site, facts } = evidence;
  const siteText = [site.about, ...input.ownerFacts, ...site.ownerFacts];
  const sourceNumbers = new Map<string, Set<string>>();
  function record(url: string, text: string) {
    const numbers = sourceNumbers.get(url) ?? new Set<string>();
    for (const n of editorialNumbers(text, language)) numbers.add(n);
    sourceNumbers.set(url, numbers);
  }
  for (const fact of facts) record(fact.url, fact.quote);
  for (const p of site.pages)
    record(
      p.url,
      [...siteText, p.title, p.snippet, p.why, ...p.says].join("\n"),
    );
  record(new URL("/", site.url).href, siteText.join("\n"));
  const keyword = new Set(editorialNumbers(input.keyword, language));
  const available = new Set([
    ...keyword,
    ...[...sourceNumbers.values()].flatMap((s) => [...s]),
  ]);
  const edits: { start: number; end: number; replacement: string }[] = [];
  for (const { raw, start } of editorialUnits(draft.markdown, language)) {
    const prose = raw.replace(
      /^(?:#{2,6}\s*)?(?:(?:part|tip|stage|step|week|rule|day|method|option|phase|level|month|mistake|way|no\.?)\s*#?\d+\b|\d+[.)])\s*/iu,
      "",
    );
    const figures = editorialNumbers(prose, language).filter(
      (n) => !keyword.has(n),
    );
    if (!figures.length) continue;
    const citations = [...prose.replace(inlineCode, "").matchAll(inlineLink)];
    const missing = figures.filter(
      (n) =>
        !(citations.length
          ? citations.some((m) => sourceNumbers.get(m[2]!)?.has(n))
          : available.has(n)),
    );
    if (!missing.length) continue;
    const [citation] = citations;
    const possible = evidence.sources.filter((s) =>
      figures.every((n) => sourceNumbers.get(s.url)?.has(n)),
    );
    const replacement = possible.length === 1 ? possible[0] : undefined;
    if (
      citations.length === 1 &&
      citation &&
      replacement &&
      evidence.sources.some(
        (s) => s.url === citation[2] && s.host === citation[1],
      ) &&
      !/[()[\]<>\s]/.test(replacement.url)
    ) {
      const index = start + raw.indexOf(citation[0]);
      edits.push({
        start: index,
        end: index + citation[0].length,
        replacement: `[${replacement.host}](${replacement.url})`,
      });
      fixes.push(
        `Reattributed ${missing.join(", ")} from ${citation[2]} to ${replacement.url}.`,
      );
      continue;
    }
    const factIds = facts
      .filter((f) =>
        missing.some(
          (n) =>
            sourceNumbers.get(f.url)?.has(n) && numberSupported(n, f.quote),
        ),
      )
      .map((f) => f.id);
    issues.push({
      code: "unsupported_number",
      severity: "block",
      passage: raw,
      factIds,
      message: `${citations.length ? "The cited page" : "The evidence"} does not support ${missing.join(", ")}. Check the amount, unit and attribution.`,
    });
  }
  let markdown = draft.markdown;
  for (const { start, end, replacement } of edits.reverse())
    markdown = markdown.slice(0, start) + replacement + markdown.slice(end);
  return markdown;
}
