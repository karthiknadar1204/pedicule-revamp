import type { Funding, Supplier } from "@repo/contracts";

export const payers = {
  trial: "Trial credits",
  managed: "Managed usage",
  customer: "Your API key",
} satisfies Record<Funding, string>;

export const suppliers = {
  openai: "OpenAI",
  openrouter: "OpenRouter",
} satisfies Record<Supplier, string>;

export function decimal(micros: number) {
  const digits = String(micros).padStart(7, "0");
  const fraction = digits.slice(-6).replace(/0+$/, "").padEnd(2, "0");
  return digits.slice(0, -6) + "." + fraction;
}

export function usd(micros: number) {
  return "$" + decimal(micros);
}

export function observations(count: number) {
  return count + (count === 1 ? " observation" : " observations");
}

const timestamp = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

export function time(iso: string) {
  return timestamp.format(new Date(iso));
}
