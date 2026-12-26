import type { Funding, Supplier, ObservationRoute } from "@repo/contracts";

export const payers = {
  trial: "Historical run",
  managed: "Historical run",
  customer: "Your API key",
} satisfies Record<Funding, string>;

export const suppliers = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  perplexity: "Perplexity",
  openrouter: "OpenRouter",
  concentrate: "Concentrate",
  merge: "Merge Gateway",
  dataforseo: "DataForSEO",
  typesafe: "TypeSafe Jev",
} satisfies Record<Supplier, string>;

export const routeSuppliers = suppliers;

export const logins = {
  "api-key": "API key",
  "signed-in": "Signed in",
  "signed-out": "Signed out",
  unknown: "Supplier session unknown",
};

const channels = { api: "Direct API", router: "Router", app: "App" };

export function route(target: ObservationRoute) {
  return [
    routeSuppliers[target.supplier],
    channels[target.channel],
    logins[target.login],
  ].join(" · ");
}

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

export function localDate(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "shortOffset",
  }).format(new Date(iso));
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
