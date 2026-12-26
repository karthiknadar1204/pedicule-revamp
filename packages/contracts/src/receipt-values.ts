export type ObjectFields = Record<string, unknown>;

export function object(value: unknown): value is ObjectFields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function records(value: unknown): ObjectFields[] {
  if (!Array.isArray(value) || !value.every(object))
    throw new Error("Invalid response items");
  return value;
}

export function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function safeUrl(text: unknown): text is string {
  if (
    typeof text !== "string" ||
    !/^https?:\/\//i.test(text) ||
    /[\\\s\p{Cc}]/u.test(text)
  )
    return false;
  const url = URL.parse(text);
  return !!url && !url.username && !url.password;
}

export function nonblank(text: unknown): text is string {
  return typeof text === "string" && !!text.trim();
}
