import type { ReportFilters } from "@repo/contracts";

export type Query = Record<string, string | undefined>;
export const pages = {
  home: "Home",
  visibility: "Visibility",
  prompts: "Prompts",
  competitors: "Competitors",
  sources: "Sources",
};
export type Page = keyof typeof pages;
export const channels = { app: "App", api: "Direct API", router: "Router" };
export function insightsPath(workspace: string, project: string) {
  return "/insights?" + new URLSearchParams({ workspace, project });
}
export function reportsPath(workspace: string, project: string) {
  return "/reports?" + new URLSearchParams({ workspace, project });
}
export function carry(base: string, query: Query, keys: string[]) {
  const args = new URLSearchParams();
  for (const key of keys) if (query[key]) args.set(key, query[key]!);
  return args.size ? base + "&" + args : base;
}
export function route(
  page: Page,
  workspace: string,
  project: string,
  filters: ReportFilters,
) {
  const params = new URLSearchParams({ workspace, project });
  for (const [key, value] of Object.entries(filters))
    if (value) params.set(key, value);
  return "/" + page + "?" + params;
}
export function periodName(from: string, to: string) {
  const format = (d: string) =>
    new Date(d + "T00:00:00Z").toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
  return from === to ? format(from) : format(from) + " – " + format(to);
}
export function percent(rate: number | null) {
  if (rate === null) return "—";
  if (rate > 0 && rate < 0.001) return "<0.1%";
  if (rate < 1 && rate > 0.999) return ">99.9%";
  return new Intl.NumberFormat("en", {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(rate);
}
