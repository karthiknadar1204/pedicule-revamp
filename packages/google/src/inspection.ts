import {
  searchconsole,
  type searchconsole_v1,
} from "@googleapis/searchconsole";
import {
  googleMatch,
  type GoogleInspection,
  type GoogleProperty,
} from "@repo/contracts";
import { authorized, GoogleError, request } from "./request";

export function inspectionQuery(
  property: GoogleProperty,
  page: string,
): searchconsole_v1.Schema$InspectUrlIndexRequest {
  const url = URL.parse(page);
  if (
    property.service !== "search" ||
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    !googleMatch(page, property)
  )
    throw new GoogleError("invalid");
  return { siteUrl: property.id, inspectionUrl: page, languageCode: "en-US" };
}

export function indexStatus(
  data: searchconsole_v1.Schema$InspectUrlIndexResponse,
) {
  const status = data.inspectionResult?.indexStatusResult;
  if (!status) throw new GoogleError("invalid");
  return {
    verdict: status.verdict ?? null,
    coverage: status.coverageState ?? null,
    lastCrawledAt: status.lastCrawlTime ?? null,
  };
}

export async function inspectPage(
  accessToken: string,
  property: GoogleProperty,
  page: string,
): Promise<GoogleInspection> {
  const checkedAt = new Date().toISOString();
  try {
    const result = await request(async () => {
      const requestBody = inspectionQuery(property, page);
      const client = searchconsole({
        version: "v1",
        ...authorized(accessToken),
      });
      const { data } = await client.urlInspection.index.inspect({
        requestBody,
      });
      return indexStatus(data);
    });
    return { page, checkedAt, ...result, error: null };
  } catch (error) {
    return {
      page,
      checkedAt,
      verdict: null,
      coverage: null,
      lastCrawledAt: null,
      error: error instanceof GoogleError ? error.kind : "retry",
    };
  }
}
