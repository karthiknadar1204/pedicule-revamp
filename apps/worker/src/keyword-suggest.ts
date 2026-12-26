export function suggestionQueries(seed: string, modifiers: string[]) {
  const clean = seed.trim().toLowerCase();
  if (!clean) return [];
  const all = [clean];
  for (const raw of modifiers.slice(0, 8)) {
    const term = raw.trim().toLowerCase();
    if (!term) continue;
    all.push(
      term === "vs" || term === "for" ? clean + " " + term : term + " " + clean,
    );
  }
  return [...new Set(all)];
}

async function phrases(query: string, language: string) {
  const params = new URLSearchParams({
    client: "firefox",
    hl: language,
    q: query,
  });
  const result = await fetch(
    "https://suggestqueries.google.com/complete/search?" + params,
    {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; Pedicule/1.0)" },
    },
  );
  if (!result.ok) return [];
  const body: unknown = await result.json();
  return Array.isArray(body) && Array.isArray(body[1])
    ? body[1].filter((s): s is string => typeof s === "string")
    : [];
}

export function mergeSuggestions(
  seed: string,
  batches: PromiseSettledResult<string[]>[],
) {
  const out = new Set<string>();
  for (const batch of batches) {
    if (batch.status !== "fulfilled") continue;
    for (const s of batch.value) {
      const term = s.trim().toLowerCase();
      if (term && term !== seed.trim().toLowerCase()) out.add(term);
    }
  }
  return [...out];
}

export async function suggestKeywords(
  seed: string,
  modifiers: string[],
  language: string,
) {
  const queries = suggestionQueries(seed, modifiers);
  const results = await Promise.allSettled(
    queries.map((q) => phrases(q, language)),
  );
  return mergeSuggestions(seed, results);
}
