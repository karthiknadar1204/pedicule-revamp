import {
  searchPeriodLimit,
  type SearchDay,
  type SearchMetrics,
  type SearchFilters,
  type SearchRank,
} from "@repo/contracts";

export const day = 86400000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
export const earlier = (date: string, days: number) =>
  iso(Date.parse(date) - days * day);

export function searchPeriod(to: string, filters: SearchFilters) {
  const start = filters.from ?? earlier(filters.to ?? to, 27);
  const end = filters.to ?? filters.from ?? to;
  const [first, last] = start < end ? [start, end] : [end, start];
  const days = 1 + (Date.parse(last) - Date.parse(first)) / day;
  if (!Number.isInteger(days) || days > searchPeriodLimit)
    throw new RangeError("Invalid search period");
  return {
    from: first,
    to: last,
    previousFrom: earlier(first, days),
    previousTo: earlier(first, 1),
  };
}

export function articleSince(publishedAt: string | null, now: string) {
  const floor = Date.parse(now) - 480 * day;
  const published = publishedAt && Date.parse(publishedAt);
  return iso(
    published && Number.isFinite(published)
      ? Math.max(floor, published - day)
      : floor,
  );
}

export function articleSeries(
  stored: SearchDay[],
  direct: SearchDay[],
  publishedAt: string | null,
  now: string,
) {
  const source = direct.length ? direct : stored;
  const lookup = new Map(source.map((d) => [d.date, d]));
  const dates = [...lookup.keys()].sort();
  const first = publishedAt?.slice(0, 10) ?? dates[0];
  if (!first) return [];
  const start = Math.max(
    Date.parse(first),
    Date.parse(articleSince(null, now)),
  );
  const end = Math.max(
    Date.parse(dates.at(-1) ?? "1970-01-01"),
    Date.parse(earlier(now, 3)),
  );
  const result: SearchDay[] = [];
  for (let time = start; time <= Math.min(end, Date.parse(now)); time += day) {
    const date = iso(time),
      row = lookup.get(date);
    result.push({
      date,
      clicks: row?.clicks ?? 0,
      impressions: row?.impressions ?? 0,
      position: row?.impressions ? row.position : null,
    });
  }
  return result;
}

export const fold = (query: string) => query.trim().toLowerCase();

export function pageKey(page: string) {
  const url = URL.parse(page);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    return null;
  return (
    url.host.replace(/^www\./, "") +
    (url.pathname.replace(/\/+$/, "").toLowerCase() || "/")
  );
}

export function sitePage(page: string, site: string) {
  const key = pageKey(page),
    scope = pageKey(site.includes("://") ? site : "https://" + site);
  if (!scope || !key) return false;
  return key === scope || key.startsWith(scope.replace(/\/$/, "") + "/");
}

export function metrics(history: SearchDay[]): SearchMetrics {
  let clicks = 0,
    impressions = 0,
    weight = 0,
    score = 0,
    days = 0;
  for (const row of history) {
    clicks += row.clicks;
    impressions += row.impressions;
    if (!row.impressions) continue;
    days++;
    if (row.position === null) continue;
    weight += row.impressions;
    score += row.position * row.impressions;
  }
  return {
    clicks,
    impressions,
    days,
    ctr: impressions ? clicks / impressions : null,
    position: weight ? score / weight : null,
  };
}

export function dailyHistory(rows: SearchDay[]): SearchDay[] {
  const byDate = new Map<string, SearchDay[]>();
  for (const row of rows) {
    const group = byDate.get(row.date);
    if (group) group.push(row);
    else byDate.set(row.date, [row]);
  }
  return [...byDate]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, entries]) => {
      const { clicks, impressions, position } = metrics(entries);
      return { date, clicks, impressions, position };
    });
}

export function trackedHistory(
  terms: string[],
  rows: { query: string; history: SearchDay[] }[],
  to: string,
): SearchRank[] {
  const tracked = new Map<string, string>();
  for (const term of terms)
    if (term.trim()) tracked.set(fold(term), term.trim());
  const samples = new Map<string, SearchDay[]>();
  for (const row of rows) {
    const key = fold(row.query);
    if (!tracked.has(key)) continue;
    const group = samples.get(key) ?? [];
    group.push(...row.history.filter((d) => d.date <= to));
    samples.set(key, group);
  }
  return [...tracked].map(([key, query]) => {
    const observations = dailyHistory(samples.get(key) ?? []);
    const history: SearchRank["history"] = [];
    for (const [index, point] of observations.entries()) {
      if (!point.position || point.position < 0) continue;
      const start = earlier(point.date, 7);
      const window = observations
        .slice(Math.max(0, index - 7), index + 1)
        .filter((d) => d.date >= start);
      const { position } = metrics(window);
      if (position)
        history.push({ date: point.date, position: Math.round(position) });
    }
    const last = history.at(-1);
    const before = (days: number) => {
      const cutoff = earlier(to, days);
      for (let i = history.length - 1; i >= 0; i--) {
        const row = history[i]!;
        if (row.date <= cutoff) return row.position;
      }
      return null;
    };
    const previous = before(7),
      month = before(30);
    return {
      query,
      current: last?.position ?? null,
      lastSeen: last?.date ?? null,
      previous,
      change: previous !== null && last ? previous - last.position : null,
      change30: month !== null && last ? month - last.position : null,
      history,
    };
  });
}
