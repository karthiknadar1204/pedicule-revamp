import {
  setupMarkets,
  setupEdit,
  type SetupPreferences,
  type SetupState,
  type Qualification,
  type SiteRead,
} from "@repo/contracts";
import { type WebsiteSetup } from "./setup-types";
import type { Site } from "./inventory";
import { WorkspaceError } from "./tenant";

const countries = new Intl.DisplayNames(["en"], { type: "region" });
const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
export const marketName = (country: string) =>
  country ? (countries.of(country) ?? country) : "";
function market(value: string) {
  const term = value.toLowerCase().trim();
  return setupMarkets.find(
    ({ country }) =>
      country.toLowerCase() === term ||
      marketName(country).toLowerCase() === term,
  );
}
export function inferredMarket(
  site: Pick<Site, "market" | "language">,
  q: Qualification | undefined,
  language: string | null,
) {
  const raw = (site.language || language || q?.language || "")
    .trim()
    .toLowerCase();
  const code = raw.split(/[-_]/)[0]!;
  const match = setupMarkets
    .flatMap((m) => m.languages)
    .find((l) => l === code || languageNames.of(l)?.toLowerCase() === raw);
  const selected =
    market(site.market) ??
    market(raw.split(/[-_]/)[1] ?? "") ??
    market(q?.country ?? "") ??
    setupMarkets.find((m) => m.languages[0] === match) ??
    setupMarkets[0]!;
  return {
    country: selected.country,
    language:
      match && selected.languages.includes(match)
        ? match
        : selected.languages[0]!,
  };
}
export function preferences(
  site: Site,
  read: SiteRead | null,
  profile: { name: string; short: string; language: string } | null,
): SetupPreferences {
  const setup = site.setup;
  const q = setup?.qualification;
  return {
    company:
      site.company ||
      profile?.name ||
      read?.name ||
      q?.company ||
      site.hostname,
    description: site.description || profile?.short || read?.description || "",
    ...inferredMarket(site, q, profile?.language || read?.language || null),
    review: false,
    launchDate: null,
    ownerFacts: [],
    houseRules: "",
    disabledBlocks: [],
    disabledTypes: [],
    ...setup?.editorial,
  };
}
export function editorial(
  input: SetupPreferences,
): NonNullable<WebsiteSetup["editorial"]> {
  const { review, houseRules, launchDate, country, language } = input;
  if (
    !setupMarkets.some(
      (m) => m.country === country && m.languages.includes(language),
    )
  )
    throw new WorkspaceError(400, "SETUP_MARKET");
  const parsed = setupEdit.safeParse(input);
  if (!parsed.success) throw new WorkspaceError(400, "INVALID_INPUT");
  const seen = new Set<string>();
  const ownerFacts = (parsed.data.ownerFacts ?? []).filter((text) => {
    const key = text.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    review,
    ...(parsed.data.author ? { author: parsed.data.author } : {}),
    houseRules: houseRules.trim(),
    launchDate,
    ownerFacts,
    disabledBlocks: parsed.data.disabledBlocks ?? [],
    disabledTypes: parsed.data.disabledTypes ?? [],
  };
}
export function launchAge(
  setup: WebsiteSetup,
  search: string | null,
  published: string | null,
): SetupState["age"] {
  const { registeredAt = null, archivedAt = null } = setup.age ?? {};
  const owner = setup.editorial?.launchDate;
  const archive =
    archivedAt && (!search || archivedAt < search) ? archivedAt : null;
  const launchedAt = owner || archive || search || published || null;
  const source = owner
    ? "owner"
    : archive
      ? "archive"
      : search
        ? "search"
        : published
          ? "site"
          : null;
  const horizon = new Date();
  horizon.setUTCMonth(horizon.getUTCMonth() - 16);
  horizon.setUTCDate(horizon.getUTCDate() + 7);
  return {
    registeredAt,
    archivedAt,
    launchedAt,
    source,
    atLeast:
      source === "search" &&
      !!search &&
      search <= horizon.toISOString().slice(0, 10),
  };
}
