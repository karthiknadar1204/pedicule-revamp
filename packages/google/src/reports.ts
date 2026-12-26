import {
  analyticsdata,
  type analyticsdata_v1beta,
} from "@googleapis/analyticsdata";
import {
  searchconsole,
  type searchconsole_v1,
} from "@googleapis/searchconsole";
import type { GoogleBatch, GoogleRequest, GoogleRow } from "@repo/contracts";
import { searchHours } from "./hourly";
import { authorized, GoogleError, request } from "./request";

const batchSize = 1000;

function row(
  date: string,
  key: string,
  source: string,
  query: GoogleRequest,
): GoogleRow {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < query.from || date > query.to)
    throw new GoogleError("invalid");
  return {
    date,
    key,
    source,
    clicks: 0,
    impressions: 0,
    position: null,
    sessions: 0,
    keyEvents: 0,
    signups: 0,
    purchases: 0,
  };
}

function number(value: string | number | null | undefined) {
  if (value == null || value === "" || !Number.isFinite(+value) || +value < 0)
    throw new GoogleError("invalid");
  return +value;
}

function count(value: string | number | null | undefined) {
  const result = number(value);
  if (!Number.isSafeInteger(result)) throw new GoogleError("invalid");
  return result;
}

export function searchQuery(
  query: GoogleRequest,
): searchconsole_v1.Schema$SearchAnalyticsQueryRequest {
  const { report, property } = query;
  if (
    property.service !== "search" ||
    report === "hours" ||
    report === "sessions" ||
    report === "events"
  )
    throw new GoogleError("invalid");
  return {
    startDate: query.from,
    endDate: query.to,
    type: "web",
    dataState: query.fresh ? "all" : "final",
    dimensions: {
      totals: ["date"],
      pages: ["date", "page"],
      queries: ["date", "query"],
      pairs: ["date", "query", "page", "country", "device"],
    }[report],
    aggregationType:
      report === "pages" || report === "pairs" ? "auto" : "byProperty",
    rowLimit: batchSize,
    startRow: query.offset,
  };
}

export function searchBatch(
  query: GoogleRequest,
  data: searchconsole_v1.Schema$SearchAnalyticsQueryResponse,
): GoogleBatch {
  const pairs = query.report === "pairs";
  const metadata = data.metadata as
    | (searchconsole_v1.Schema$Metadata & {
        first_incomplete_date?: string;
      })
    | undefined;
  const incomplete =
    metadata?.firstIncompleteDate ?? metadata?.first_incomplete_date;
  if (pairs && data.responseAggregationType === "byProperty")
    throw new GoogleError("invalid");
  const rows = (data.rows ?? []).map(
    ({ keys, clicks, impressions, position }) => {
      const [date, key = "", page, country, device] = keys ?? [];
      if (!date || (query.report === "totals") !== (key === ""))
        throw new GoogleError("invalid");
      const item = row(date, key, "", query);
      if (pairs) {
        if (
          !page ||
          !/^https?:\/\//i.test(page) ||
          !country ||
          !/^[a-z]{3}$/i.test(country) ||
          !device ||
          !/^(desktop|mobile|tablet)$/i.test(device)
        )
          throw new GoogleError("invalid");
        item.source = page;
        item.country = country.toLowerCase();
        item.device = device.toUpperCase();
      }
      item.provisional = !!incomplete && date >= incomplete;
      item.clicks = count(clicks);
      item.impressions = count(impressions);
      item.position = position == null ? null : number(position);
      return item;
    },
  );
  const offset = query.offset + rows.length;
  return {
    rows,
    next: rows.length === batchSize ? offset : null,
    limited: query.from === query.to && offset >= 50_000,
  };
}

export function analyticsQuery(
  query: GoogleRequest,
): analyticsdata_v1beta.Schema$RunReportRequest {
  const { report, property } = query;
  if (
    property.service !== "analytics" ||
    !/^\d+$/.test(property.id) ||
    !property.streamId ||
    !/^\d+$/.test(property.streamId) ||
    (report !== "sessions" && report !== "events")
  )
    throw new GoogleError("invalid");
  const events = report === "events";
  const stream = {
    filter: {
      fieldName: "streamId",
      stringFilter: {
        matchType: "EXACT",
        value: property.streamId,
      },
    },
  };
  const selected = {
    filter: {
      fieldName: "eventName",
      inListFilter: {
        values: ["sign_up", "purchase"],
        caseSensitive: true,
      },
    },
  };
  const filters: analyticsdata_v1beta.Schema$FilterExpression[] = [stream];
  if (property.siteUrl) {
    const uri = URL.parse(property.siteUrl);
    if (!uri || !["http:", "https:"].includes(uri.protocol))
      throw new GoogleError("invalid");
    filters.push({
      filter: {
        fieldName: "hostName",
        stringFilter: {
          matchType: "EXACT",
          value: uri.hostname,
          caseSensitive: false,
        },
      },
    });
  }
  if (events) filters.push(selected);
  const fields = ["date", "landingPage", "sessionSource"];
  if (events) fields.push("eventName");
  return {
    dateRanges: [{ startDate: query.from, endDate: query.to }],
    dimensions: fields.map((name) => ({ name })),
    metrics: (events ? ["eventCount"] : ["sessions", "keyEvents"]).map(
      (name) => ({ name }),
    ),
    dimensionFilter:
      filters.length === 1 ? stream : { andGroup: { expressions: filters } },
    orderBys: fields.map((dimensionName) => ({ dimension: { dimensionName } })),
    offset: String(query.offset),
    limit: String(events ? batchSize + 1 : batchSize),
  };
}

function analyticsRow(
  query: GoogleRequest,
  entry: analyticsdata_v1beta.Schema$Row,
) {
  const [date, key, source, event] = entry.dimensionValues ?? [];
  const [first, second] = entry.metricValues ?? [];
  if (!date?.value || !/^\d{8}$/.test(date.value) || !key || !source)
    throw new GoogleError("invalid");
  const day = date.value.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  const result = row(
    day,
    key.value || "(not set)",
    source.value || "(not set)",
    query,
  );
  if (query.report === "sessions") {
    result.sessions = count(first?.value);
    result.keyEvents = number(second?.value);
  } else if (event?.value === "sign_up") {
    result.signups = count(first?.value);
  } else if (event?.value === "purchase") {
    result.purchases = count(first?.value);
  } else throw new GoogleError("invalid");
  return result;
}

function sameBucket(a: GoogleRow, b: GoogleRow) {
  return a.date === b.date && a.key === b.key && a.source === b.source;
}

export function analyticsBatch(
  query: GoogleRequest,
  data: analyticsdata_v1beta.Schema$RunReportResponse,
): GoogleBatch {
  const meta = data.metadata;
  if (meta?.timeZone && meta.timeZone !== query.property.timeZone)
    throw new GoogleError("invalid");
  const rows: GoogleRow[] = [];
  let consumed = 0;
  for (const entry of data.rows ?? []) {
    const item = analyticsRow(query, entry);
    const previous = rows.at(-1);
    if (query.report === "events" && previous && sameBucket(previous, item)) {
      previous.signups += item.signups;
      previous.purchases += item.purchases;
    } else if (consumed === batchSize) break;
    else rows.push(item);
    consumed++;
  }
  const next = query.offset + consumed;
  const more = next < (data.rowCount ?? 0);
  if (more && consumed === 0) throw new GoogleError("retry");
  return {
    rows,
    next: more ? next : null,
    limited: Boolean(
      meta?.dataLossFromOtherRow ||
      meta?.subjectToThresholding ||
      meta?.samplingMetadatas?.length ||
      meta?.dataTruncationReasons?.length ||
      meta?.schemaRestrictionResponse?.activeMetricRestrictions?.length,
    ),
  };
}

export function googleBatch(
  accessToken: string,
  query: GoogleRequest,
): Promise<GoogleBatch> {
  return request(async () => {
    const client = authorized(accessToken);
    if (query.property.service === "search") {
      const { data } = await searchconsole({
        version: "v1",
        ...client,
      }).searchanalytics.query({
        siteUrl: query.property.id,
        requestBody: searchQuery(query),
      });
      const batch = searchBatch(query, data);
      if (query.report === "totals" && query.offset === 0 && query.fresh) {
        try {
          batch.hours = await searchHours(accessToken, query.property);
        } catch (error) {
          if (!(error instanceof GoogleError)) throw error;
          console.warn("Hourly Search Console import skipped", error.kind);
        }
      }
      return batch;
    }
    const { data } = await analyticsdata({
      version: "v1beta",
      ...client,
    }).properties.runReport({
      property: "properties/" + query.property.id,
      requestBody: analyticsQuery(query),
    });
    return analyticsBatch(query, data);
  });
}
