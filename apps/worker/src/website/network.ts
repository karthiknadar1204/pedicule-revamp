import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

export type Network = {
  dns: Resolver;
  send: (destination: URL, options: BunFetchRequestInit) => Promise<Response>;
};

export class SiteError extends Error {
  constructor(
    readonly status: "blocked" | "unreadable",
    reason: string,
  ) {
    super(reason);
  }
}

export class MissingAddress extends SiteError {}

export const network: Network = {
  dns: new Resolver({ timeout: 1500, tries: 2 }),
  send(destination, options) {
    const proxies = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"];
    if (
      proxies.some(
        (name) => process.env[name] || process.env[name.toLowerCase()],
      )
    )
      throw new SiteError("unreadable", "network_error");
    return fetch(destination, options);
  },
};

const limits = {
  page: 1024 ** 2,
  robots: 512 * 1024,
  sitemap: 512 * 1024,
  proof: 4096,
  registry: 256 * 1024,
  archive: 4096,
};
const formats = {
  page: ["text/html", "application/xhtml+xml"],
  robots: ["text/plain"],
  sitemap: ["text/xml", "application/xml"],
  proof: ["text/plain", "application/octet-stream"],
  registry: ["application/rdap+json", "application/json"],
  archive: ["text/plain"],
};
type Resource = keyof typeof limits;
export const agent = "PediculeBot";

function ensurePublic(address: string) {
  const ip = ipaddr.parse(address);
  if (
    ip.range() !== "unicast" ||
    (ip.kind() === "ipv6" && ip.toByteArray()[0]! >> 5 !== 1)
  )
    throw new SiteError("blocked", "private_destination");
}

function hostname(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, "");
}

export function websiteUrl(value: string, base?: URL) {
  const url = URL.parse(value, base);
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    url.href.length > 2048
  )
    throw new SiteError("blocked", "invalid_url");
  const host = hostname(url);
  if (isIP(host)) ensurePublic(host);
  else if (
    !host.includes(".") ||
    /(?:^|\.)(?:localhost|local|internal|lan|home\.arpa)\.?$/i.test(host)
  )
    throw new SiteError("blocked", "private_destination");
  url.hash = "";
  return url;
}

async function addressFor(dns: Resolver, host: string) {
  if (isIP(host)) return host;
  const results = await Promise.allSettled([
    dns.resolve4(host),
    dns.resolve6(host),
  ]);
  const addresses = results.flatMap((result) =>
    result.status === "fulfilled" ? result.value : [],
  );
  if (!addresses[0]) {
    const absent = results.every(
      (result) =>
        result.status === "rejected" && result.reason?.code === "ENOTFOUND",
    );
    if (absent) throw new MissingAddress("unreadable", "network_error");
    throw new SiteError("unreadable", "network_error");
  }
  for (const address of addresses) ensurePublic(address);
  return addresses[0];
}

async function text(
  response: Response,
  resource: Resource,
  sampleBytes: number | undefined,
) {
  const contentType = response.headers
    .get("content-type")
    ?.split(";")[0]
    ?.toLowerCase()
    .trim();
  const encoding = response.headers.get("content-encoding");
  if (
    !contentType ||
    !formats[resource].includes(contentType) ||
    (encoding && encoding !== "identity")
  )
    throw new SiteError("unreadable", "unsupported_type");
  const sample =
    sampleBytes !== undefined &&
    (resource === "page" || resource === "sitemap");
  const limit = sample
    ? Math.min(sampleBytes, limits[resource])
    : limits[resource];
  if (!sample && Number(response.headers.get("content-length")) > limit)
    throw new SiteError("unreadable", "too_large");
  if (!response.body) return { body: "", partial: false };
  const chunks: Uint8Array[] = [];
  let length = 0;
  let partial = false;
  for await (const part of response.body) {
    if (length + part.byteLength > limit) {
      if (!sample) throw new SiteError("unreadable", "too_large");
      chunks.push(part.subarray(0, limit - length));
      length = limit;
      partial = true;
      break;
    }
    length += part.byteLength;
    chunks.push(part);
  }
  return { body: Buffer.concat(chunks, length).toString("utf8"), partial };
}

function transport(network: Network, signal: AbortSignal) {
  const addresses = new Map<string, string>();
  return async (url: URL, accept: string) => {
    signal.throwIfAborted();
    const destination = websiteUrl(url.href);
    const host = hostname(destination);
    const address =
      addresses.get(host) ?? (await addressFor(network.dns, host));
    addresses.set(host, address);
    destination.hostname = isIP(address) === 6 ? `[${address}]` : address;
    if (hostname(destination) !== address)
      throw new SiteError("blocked", "invalid_url");
    signal.throwIfAborted();
    return network.send(destination, {
      headers: {
        Host: url.host,
        "User-Agent": agent + "/1.0",
        "Accept-Encoding": "identity",
        Accept: accept,
      },
      tls: { serverName: host, rejectUnauthorized: true },
      redirect: "manual",
      credentials: "omit",
      keepalive: false,
      decompress: false,
      signal,
    });
  };
}

export function guardedFetch(
  url: URL,
  signal: AbortSignal,
  net: Network = network,
) {
  return transport(net, signal)(url, "*/*");
}

export function publicClient(
  network: Network,
  signal: AbortSignal,
  sampleBytes?: number,
) {
  const request = transport(network, signal);
  return async (url: URL, resource: Resource) => {
    const response = await request(url, formats[resource].join(", "));
    try {
      const content =
        response.status === 200
          ? await text(response, resource, sampleBytes)
          : { body: "", partial: false };
      return { status: response.status, headers: response.headers, ...content };
    } finally {
      if (!response.bodyUsed) await response.body?.cancel();
    }
  };
}

export type Client = ReturnType<typeof publicClient>;
