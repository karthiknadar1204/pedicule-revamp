import { parse } from "csv-parse/browser/esm/sync";
import {
  questionInput,
  type LibraryState,
  type QuestionInput,
  type QuestionKind,
} from "./library";
import { classifyQuestion, duplicateKey } from "./questions";

const columns = [
  "text",
  "product",
  "buyer",
  "topic",
  "market",
  "language",
  "journey",
  "specificity",
  "intent",
  "constraints",
  "targetUrl",
  "track",
  "evidence",
] as const;
type Fields = Partial<Record<(typeof columns)[number], string>>;
export type QuestionPreview = {
  row: number;
  question: QuestionInput | null;
  duplicate: boolean;
  kind: QuestionKind | null;
  error: string | null;
};

function readCsv(csv: string) {
  if (new TextEncoder().encode(csv).byteLength > 1024 * 1024)
    throw new Error("Choose a CSV file up to 1 MB.");
  try {
    return parse(csv, {
      bom: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      to: 102,
    });
  } catch {
    throw new Error("Check the CSV quotes and commas.");
  }
}

function resolve(
  items: { id: string; name: string }[],
  name: string | undefined,
  fallback: string,
) {
  return items.find((item) =>
    name
      ? item.name.toLowerCase() === name.toLowerCase()
      : item.id === fallback,
  )?.id;
}

export function previewQuestions(
  csv: string,
  context: LibraryState,
  defaults: QuestionInput,
): QuestionPreview[] {
  const [header, ...rows] = readCsv(csv);
  if (!header)
    throw new Error("Choose a CSV file with a header and questions.");
  const keys = header.map((name) => {
    const key = columns.find(
      (key) => key.toLowerCase() === name.trim().toLowerCase(),
    );
    if (!key) throw new Error(`Unknown CSV column “${name}”.`);
    return key;
  });
  if (!keys.includes("text"))
    throw new Error("Include a text column for the question.");
  if (new Set(keys).size !== keys.length)
    throw new Error("Use each CSV column only once.");
  if (!rows.length || rows.length > 100)
    throw new Error("Include 1 to 100 questions per import.");

  const seen = new Set(context.prompts.map(duplicateKey));
  return rows.map((values, index) => {
    const row = index + 2;
    const invalid = (error: string) => ({
      row,
      error,
      question: null,
      duplicate: false,
      kind: null,
    });
    if (keys.length !== values.length)
      return invalid("Match the number of columns in the header.");
    const fields: Fields = {};
    keys.forEach((key, i) => {
      const value = values[i]!.trim();
      if (value) fields[key] = value;
    });
    const { product, buyer, topic, ...details } = fields;
    const productId = resolve(context.products, product, defaults.productId);
    const buyerId = resolve(context.buyers, buyer, defaults.buyerId);
    const topicId = resolve(context.topics, topic, defaults.topicId);
    if (!productId) return invalid("Choose an existing product.");
    if (!buyerId) return invalid("Choose an existing buyer group.");
    if (!topicId) return invalid("Choose an existing topic.");
    const result = questionInput.safeParse({
      ...defaults,
      ...details,
      text: fields.text,
      productId,
      buyerId,
      topicId,
      source: "csv",
    });
    if (!result.success)
      return invalid(
        `Check the ${String(result.error.issues[0]!.path[0])} field.`,
      );
    const question = result.data;
    const key = duplicateKey(question);
    const duplicate = seen.has(key);
    seen.add(key);
    return {
      row,
      question,
      duplicate,
      kind: classifyQuestion(question.text, context),
      error: null,
    };
  });
}
