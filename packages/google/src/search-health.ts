import {
  searchconsole,
  type searchconsole_v1,
} from "@googleapis/searchconsole";
import type { GoogleProperty } from "@repo/contracts";
import { inspectionQuery } from "./inspection";
import { authorized, GoogleError } from "./request";

type Article = { page: string; from: string };

export function impressionQuery(
  property: GoogleProperty,
  { page, from }: Article,
  now: Date,
): searchconsole_v1.Schema$SearchAnalyticsQueryRequest {
  inspectionQuery(property, page);
  const path = new URL(page).pathname.replace(/\/+$/, "");
  const endDate = now.toISOString().slice(0, 10);
  if (!path || !/^\d{4}-\d\d-\d\d$/.test(from) || from > endDate)
    throw new GoogleError("invalid");
  return {
    startDate: from,
    endDate,
    dimensions: ["page"],
    dimensionFilterGroups: [
      {
        filters: [
          { dimension: "page", operator: "contains", expression: path },
        ],
      },
    ],
    rowLimit: 50,
  };
}

export function zeroImpressions(
  data: searchconsole_v1.Schema$SearchAnalyticsQueryResponse,
) {
  if (
    data.metadata?.firstIncompleteDate ||
    data.responseAggregationType !== "byPage"
  )
    return false;
  return (data.rows ?? []).every((row) => row.impressions === 0);
}

export async function confirmZeroImpressions(
  accessToken: string,
  property: GoogleProperty,
  articles: Article[],
) {
  if (articles.length !== 3) return [];
  const client = searchconsole({ version: "v1", ...authorized(accessToken) });
  try {
    for (const article of articles) {
      const { data } = await client.searchanalytics.query({
        siteUrl: property.id,
        requestBody: impressionQuery(property, article, new Date()),
      });
      if (!zeroImpressions(data)) return [];
    }
    return articles;
  } catch {
    return [];
  }
}
