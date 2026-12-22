import type { LibraryContext, QuestionInput, QuestionKind } from "./library";

export function questionKey(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{P}\s]+/gu, " ")
    .trim();
}

export function duplicateKey(
  question: Pick<QuestionInput, "text" | "market" | "language">,
) {
  return JSON.stringify([
    questionKey(question.text),
    question.language.toLowerCase(),
    questionKey(question.market),
  ]);
}

function phrase(value: string) {
  const key = questionKey(value);
  return key ? " " + key + " " : "";
}

function mention(text: string, names: string[], exclusions: string[]) {
  for (const exclusion of exclusions.map(phrase)) {
    if (exclusion) text = text.replaceAll(exclusion, " ");
  }
  let best = "";
  for (const name of names.map(phrase)) {
    if (name.length > best.length && text.includes(name)) best = name;
  }
  return best;
}

const comparison =
  / (?:vs|versus|compar(?:e|ed|es|ing|ison|isons)|alternatives?|better than|difference between|instead of|similar to) /;

export function brandCatalog(context: LibraryContext) {
  const aliases = new Set(context.brandNames?.aliases);
  const exclusions = new Set(context.brandNames?.exclusions);
  const company = context.company.normalize("NFKC").toLowerCase();
  const products = context.products.filter((product) => {
    if (product.name.normalize("NFKC").toLowerCase() !== company) return true;
    for (const alias of product.aliases) aliases.add(alias);
    for (const excluded of product.exclusions) exclusions.add(excluded);
    return false;
  });
  return { aliases: [...aliases], exclusions: [...exclusions], products };
}

export function classifyQuestion(
  text: string,
  context: LibraryContext,
): QuestionKind {
  const words = phrase(text);
  const names = new Set<string>();
  const { products, aliases, exclusions } = brandCatalog(context);
  for (const product of products) {
    names.add(
      mention(words, [product.name, ...product.aliases], product.exclusions),
    );
  }
  names.delete("");
  if (!names.size)
    names.add(
      mention(
        words,
        [context.company, context.hostname, ...aliases],
        exclusions,
      ),
    );
  for (const rival of context.competitors) {
    if (rival.confirmed)
      names.add(
        mention(
          words,
          [rival.name, ...rival.aliases, ...rival.domains],
          rival.exclusions,
        ),
      );
  }
  names.delete("");
  if (!names.size) return "discovery";
  if (comparison.test(words)) return "comparison";
  const longest = [...names].sort((a, b) => b.length - a.length)[0]!;
  return [...names].some((name) => !longest.includes(name))
    ? "comparison"
    : "branded";
}

export function questionTemplate(
  style: QuestionKind,
  product: string,
  buyer: string,
  topic: string,
  competitor: string,
) {
  switch (style) {
    case "discovery":
      return `Which tools help ${buyer} with ${topic}?`;
    case "branded":
      return `How does ${product} help ${buyer} with ${topic}?`;
    case "comparison":
      return `How do ${product} and ${competitor} compare for ${buyer} who need ${topic}?`;
  }
}

export function questionVariant(text: string, constraints: string) {
  return [text.trim(), constraints.trim()].filter(Boolean).join("\n");
}
