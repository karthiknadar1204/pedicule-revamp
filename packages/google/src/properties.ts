import {
  analyticsadmin,
  type analyticsadmin_v1beta,
} from "@googleapis/analyticsadmin";
import {
  searchconsole,
  type searchconsole_v1,
} from "@googleapis/searchconsole";
import type { GoogleProperty, GoogleService } from "@repo/contracts";
import { authorized, GoogleError, request } from "./request";

export function searchProperties(
  entries: searchconsole_v1.Schema$WmxSite[],
): GoogleProperty[] {
  return entries.flatMap(({ siteUrl, permissionLevel }) => {
    if (
      !siteUrl ||
      !/^(sc-domain:|https?:\/\/)/.test(siteUrl) ||
      !["siteOwner", "siteFullUser", "siteRestrictedUser"].includes(
        permissionLevel ?? "",
      )
    )
      return [];
    return [
      {
        service: "search",
        id: siteUrl,
        name: siteUrl,
        siteUrl,
        timeZone: "America/Los_Angeles",
        streamId: null,
      },
    ];
  });
}

export function analyticsProperties(
  property: analyticsadmin_v1beta.Schema$GoogleAnalyticsAdminV1betaProperty,
  streams: analyticsadmin_v1beta.Schema$GoogleAnalyticsAdminV1betaDataStream[],
): GoogleProperty[] {
  const id = property.name?.match(/^properties\/(\d+)$/)?.[1];
  const timeZone = property.timeZone;
  if (!id || !timeZone) throw new GoogleError("invalid");
  return streams.flatMap((stream) => {
    if (stream.type !== "WEB_DATA_STREAM") return [];
    const match = stream.name?.match(/^properties\/(\d+)\/dataStreams\/(\d+)$/);
    if (!match || match[1] !== id || !match[2])
      throw new GoogleError("invalid");
    const name = [property.displayName, stream.displayName].filter(Boolean);
    return [
      {
        service: "analytics",
        id,
        name: [...new Set(name)].join(" · ") || id,
        timeZone,
        siteUrl: stream.webStreamData?.defaultUri || null,
        streamId: match[2],
      },
    ];
  });
}

async function streamsFor(
  admin: analyticsadmin_v1beta.Analyticsadmin,
  parent: string,
) {
  const [property, first] = await Promise.all([
    admin.properties.get({ name: parent }),
    admin.properties.dataStreams.list({ parent, pageSize: 200 }),
  ]);
  const streams = first.data.dataStreams ?? [];
  let pageToken = first.data.nextPageToken;
  while (pageToken) {
    const { data } = await admin.properties.dataStreams.list({
      parent,
      pageSize: 200,
      pageToken,
    });
    streams.push(...(data.dataStreams ?? []));
    pageToken = data.nextPageToken;
  }
  return analyticsProperties(property.data, streams);
}

export function availableStreams(
  results: PromiseSettledResult<GoogleProperty[]>[],
) {
  return results.flatMap((result) => {
    if (result.status === "fulfilled") return [result.value];
    if (
      result.reason instanceof GoogleError &&
      result.reason.kind === "forbidden"
    )
      return [];
    throw result.reason;
  });
}

export function googleProperties(
  accessToken: string,
  service: GoogleService,
): Promise<GoogleProperty[]> {
  return request(async () => {
    const options = {
      ...authorized(accessToken),
      signal: AbortSignal.timeout(30_000),
    };
    if (service === "search") {
      const client = searchconsole({ version: "v1", ...options });
      const { data } = await client.sites.list();
      return searchProperties(data.siteEntry ?? []);
    }

    const admin = analyticsadmin({ version: "v1beta", ...options });
    const names = new Set<string>();
    let pageToken: string | undefined;
    do {
      const { data } = await admin.accountSummaries.list({
        pageToken,
        pageSize: 200,
      });
      for (const account of data.accountSummaries ?? [])
        for (const { property } of account.propertySummaries ?? [])
          if (property && /^properties\/\d+$/.test(property))
            names.add(property);
      pageToken = data.nextPageToken ?? undefined;
    } while (pageToken);
    const result: GoogleProperty[][] = [];
    const properties = Array.from(names);
    for (let index = 0; index < properties.length; index += 3) {
      const streams = await Promise.allSettled(
        properties
          .slice(index, index + 3)
          .map((name) => request(() => streamsFor(admin, name))),
      );
      result.push(...availableStreams(streams));
    }
    if (properties.length && !result.length) throw new GoogleError("forbidden");
    return result.flat();
  });
}
