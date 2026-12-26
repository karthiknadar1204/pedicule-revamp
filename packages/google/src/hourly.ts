import {
  searchconsole,
  type searchconsole_v1,
} from "@googleapis/searchconsole";
import type { GoogleBatch, GoogleProperty } from "@repo/contracts";
import { authorized, GoogleError, request } from "./request";

export type SearchHour = NonNullable<GoogleBatch["hours"]>[number];
export type HourWindow = { clicks: number; impressions: number; hours: number };
type Filters = { country?: string | null; device?: string | null };
const day = 86_400_000;
const ttl = 5 * 60_000;

export function rolling24(hours: readonly SearchHour[], now: number) {
  const current: HourWindow = { clicks: 0, impressions: 0, hours: 0 };
  const previous: HourWindow = { clicks: 0, impressions: 0, hours: 0 };
  for (const hour of hours) {
    const time = Date.parse(hour.at);
    if (!Number.isFinite(time) || time < now - 2 * day || time > now) continue;
    const window = time >= now - day ? current : previous;
    window.clicks += hour.clicks;
    window.impressions += hour.impressions;
    window.hours++;
  }
  return { current, previous, asOf: new Date(now).toISOString() };
}

export function readHours(
  data: searchconsole_v1.Schema$SearchAnalyticsQueryResponse,
) {
  const metadata = data.metadata as
    | (searchconsole_v1.Schema$Metadata & {
        first_incomplete_hour?: string;
      })
    | undefined;
  const firstIncomplete =
    metadata?.firstIncompleteHour ?? metadata?.first_incomplete_hour;
  const threshold = firstIncomplete ? Date.parse(firstIncomplete) : Infinity;
  const rows = new Map<number, SearchHour>();
  for (const row of data.rows ?? []) {
    const at = row.keys?.[0];
    if (!at || !/^\d{4}-\d{2}-\d{2}T\d{2}:00:00[+-]\d{2}:\d{2}$/.test(at))
      continue;
    const time = Date.parse(at);
    if (!Number.isFinite(time)) continue;
    const clicks = row.clicks ?? 0;
    const impressions = row.impressions ?? 0;
    if (![clicks, impressions].every((n) => n >= 0 && Number.isSafeInteger(n)))
      throw new GoogleError("invalid");
    rows.set(time, { at, clicks, impressions, provisional: time >= threshold });
  }
  return [...rows.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function hourlyQuery(
  now: number,
  daysBack: number,
  filters: Filters,
): searchconsole_v1.Schema$SearchAnalyticsQueryRequest {
  const dimensions = [];
  if (filters.country)
    dimensions.push({
      dimension: "country",
      operator: "equals",
      expression: filters.country.toLowerCase(),
    });
  if (filters.device)
    dimensions.push({
      dimension: "device",
      operator: "equals",
      expression: filters.device.toUpperCase(),
    });
  return {
    startDate: new Date(now - daysBack * day).toISOString().slice(0, 10),
    endDate: new Date(now).toISOString().slice(0, 10),
    dimensions: ["hour"],
    type: "web",
    dataState: "hourly_all",
    rowLimit: 1000,
    ...(dimensions.length
      ? { dimensionFilterGroups: [{ filters: dimensions }] }
      : {}),
  };
}

function fetchHours(
  token: string,
  property: GoogleProperty,
  requestBody: searchconsole_v1.Schema$SearchAnalyticsQueryRequest,
) {
  if (property.service !== "search") throw new GoogleError("invalid");
  return request(async () => {
    const client = searchconsole({ version: "v1", ...authorized(token) });
    const { data } = await client.searchanalytics.query({
      siteUrl: property.id,
      requestBody,
    });
    return readHours(data);
  });
}

export function skipClippedDay(hours: SearchHour[]) {
  const first = hours[0]?.at.slice(0, 10);
  return hours.filter((hour) => hour.at.slice(0, 10) !== first);
}

export async function searchHours(token: string, property: GoogleProperty) {
  const hours = await fetchHours(
    token,
    property,
    hourlyQuery(Date.now(), 11, {}),
  );
  return skipClippedDay(hours);
}

export function hourCache() {
  const recent = new Map<string, ReturnType<typeof rolling24>>();
  return (scope: string, property: string, filters: Filters, now: number) => {
    for (const [id, data] of recent) {
      if (Date.parse(data.asOf) <= now - ttl) recent.delete(id);
    }
    const key = JSON.stringify([
      scope,
      property,
      filters.country,
      filters.device,
    ]);
    return {
      hit: recent.get(key),
      save(hours: SearchHour[]) {
        const result = rolling24(hours, now);
        recent.set(key, result);
        return result;
      },
    };
  };
}

const recent = hourCache();

export async function freshSearch(
  token: string,
  property: GoogleProperty,
  scope: string,
  filters: Filters,
) {
  const now = Date.now();
  const cache = recent(scope, property.id, filters, now);
  if (cache.hit) return cache.hit;
  const hours = await fetchHours(token, property, hourlyQuery(now, 3, filters));
  return cache.save(hours);
}
