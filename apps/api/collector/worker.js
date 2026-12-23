const { URL, crypto, fetch, AbortSignal, setTimeout } = globalThis;

const referrals = {
  ChatGPT: ["chatgpt.com", "chat.openai.com"],
  Claude: ["claude.ai", "claude.com"],
  Perplexity: ["perplexity.ai"],
  Gemini: ["gemini.google.com", "bard.google.com"],
  Copilot: ["copilot.microsoft.com", "copilot.com"],
  Grok: ["grok.com"],
  "You.com": ["you.com"],
  Phind: ["phind.com"],
  DeepSeek: ["chat.deepseek.com"],
  "Meta AI": ["meta.ai"],
  Mistral: ["chat.mistral.ai"],
  Poe: ["poe.com"],
};

export const sourcesByKind = {
  crawler: [
    "GPTBot",
    "OAI-SearchBot",
    "ClaudeBot",
    "Claude-SearchBot",
    "PerplexityBot",
    "Googlebot",
    "bingbot",
    "Applebot",
    "CCBot",
    "Bytespider",
    "Amazonbot",
    "Meta-ExternalAgent",
    "cohere-ai",
    "YouBot",
    "AhrefsBot",
    "SERankingBacklinksBot",
    "CHPBot",
  ],
  agent: [
    "ChatGPT-User",
    "Claude-User",
    "Perplexity-User",
    "Meta-ExternalFetcher",
  ],
  automation: ["Other automation"],
  referral: Object.keys(referrals),
};

const claudeRanges = "https://claude.com/crawling/bots.json";
export const rangeUrls = {
  "OAI-SearchBot": "https://openai.com/searchbot.json",
  GPTBot: "https://openai.com/gptbot.json",
  "ChatGPT-User": "https://openai.com/chatgpt-user.json",
  ClaudeBot: claudeRanges,
  "Claude-SearchBot": claudeRanges,
  "Claude-User": claudeRanges,
  PerplexityBot: "https://www.perplexity.ai/perplexitybot.json",
  "Perplexity-User": "https://www.perplexity.ai/perplexity-user.json",
  Googlebot:
    "https://developers.google.com/static/crawling/ipranges/common-crawlers.json",
  bingbot: "https://www.bing.com/toolbox/bingbot.json",
  Applebot: "https://search.developer.apple.com/applebot.json",
  CCBot: "https://index.commoncrawl.org/ccbot.json",
  Amazonbot: "https://developer.amazon.com/amazonbot/ip-addresses/",
};

const bots = ["agent", "crawler"].flatMap((kind) =>
  sourcesByKind[kind].map((source) => ({
    kind,
    source,
    token: new RegExp(`\\b${source}\\b`, "i"),
  })),
);

function referralHost(referer) {
  if (!referer) return "";
  try {
    const url = new URL(referer);
    return /^https?:$/.test(url.protocol) ? url.hostname : "";
  } catch {
    return "";
  }
}

function identify(url, userAgent, referer) {
  if (/\bPediculeBot\b/i.test(userAgent)) return null;
  const bot = bots.find(({ token }) => token.test(userAgent));
  if (bot) return { source: bot.source, kind: bot.kind, confidence: "claimed" };
  if (
    /(?:bot\b|spider|crawl|headless|curl\/|wget\/|python-requests|go-http-client|scrapy|playwright|puppeteer)/i.test(
      userAgent,
    )
  ) {
    return {
      source: "Other automation",
      kind: "automation",
      confidence: "claimed",
    };
  }
  const host = referralHost(referer);
  const tag = url.searchParams.get("utm_source")?.trim().toLowerCase();
  for (const [source, domains] of Object.entries(referrals)) {
    if (domains.some((d) => host === d || host.endsWith("." + d))) {
      return { source, kind: "referral", confidence: "observed" };
    }
  }
  if (!tag) return null;
  for (const [source, domains] of Object.entries(referrals)) {
    if (
      tag === source.toLowerCase() ||
      domains.includes(tag) ||
      (tag === "openai" && source === "ChatGPT")
    ) {
      return { source, kind: "referral", confidence: "observed" };
    }
  }
  return null;
}

function pageUrl(path) {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.startsWith("//") ||
    /[\\\p{Cc}]/u.test(path)
  ) {
    throw new Error("Expected a site-relative path.");
  }
  return new URL(path, "https://example.org");
}

const privatePrefix =
  /^(?:users?|profile|accounts?|auth|login|confirm|verify|reset[-_]?password|reset|invite|(?:access[-_]?)?token|api[-_]?key|session|password|secret|callback|orders?)$/i;
const identifier =
  /(?:^(?:\d{1,3}\.){3}\d{1,3}$|^(?:sk-|ped_site_|ghp_|eyJ)[a-z\d._-]{12,}$|\d{6,}|^[a-f\d-]{16,}$|^[a-z\d_]{24,}$|[a-z\d_-]{32,}.*\d|[@%:;/\\?#=\p{Cc}])/iu;

export function cleanPath(path) {
  return canonicalPath(pageUrl(path));
}

function canonicalPath(url) {
  const segments = url.pathname.split("/").filter(Boolean);
  let result = "";
  let privateRoute = false;
  for (const encoded of segments) {
    const segment = decodeURIComponent(encoded);
    const hide =
      privateRoute || segment.length > 100 || identifier.test(segment);
    const part =
      hide || segment === "[redacted]"
        ? "[redacted]"
        : encodeURIComponent(segment);
    if (result.length + part.length + 1 > 512)
      throw new Error("Path too long.");
    result += "/" + part;
    privateRoute = privateRoute || privatePrefix.test(segment);
  }
  return result || "/";
}

function validateHost(hostname) {
  if (
    typeof hostname !== "string" ||
    !/^[a-z0-9.-]{1,253}$/.test(hostname) ||
    new URL("https://" + hostname).hostname !== hostname
  ) {
    throw new Error("Invalid site hostname.");
  }
}

export function normalizeLog(row, hostname) {
  validateHost(hostname);
  const { id, at, path, status, userAgent = "", referer = "" } = row;
  if (
    typeof id !== "string" ||
    !/^[a-zA-Z0-9_-]{8,96}$/.test(id) ||
    typeof at !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(at) ||
    !Number.isFinite(Date.parse(at)) ||
    !new Date(at).toISOString().startsWith(at.slice(0, 19)) ||
    !Number.isInteger(status) ||
    status < 100 ||
    status > 599 ||
    typeof userAgent !== "string" ||
    typeof referer !== "string" ||
    (row.hostname !== undefined && row.hostname !== hostname)
  ) {
    throw new Error("Invalid access log record.");
  }
  const url = pageUrl(path);
  const safePath = canonicalPath(url);
  const source = identify(url, userAgent, referer);
  if (!source) return null;
  return {
    id,
    at: new Date(at).toISOString(),
    path: safePath,
    status,
    ...source,
  };
}

function address(input) {
  if (typeof input !== "string") return null;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(input)) {
    if (/(?:^|\.)0\d/.test(input)) return null;
    const bytes = input.split(".").map(Number);
    if (bytes.some((byte) => byte > 255)) return null;
    return {
      bits: 32,
      value: bytes.reduce((v, b) => v * 256n + BigInt(b), 0n),
    };
  }
  if (!/^[a-f\d:]{2,39}$/i.test(input)) return null;
  const [start, end, extra] = input.split("::");
  const left = start ? start.split(":") : [];
  const right = end ? end.split(":") : [];
  const padding = 8 - left.length - right.length;
  if (extra !== undefined || (end === undefined ? padding !== 0 : padding < 1))
    return null;
  const words = [...left, ...Array(padding).fill("0"), ...right];
  if (!words.every((word) => /^[a-f\d]{1,4}$/i.test(word))) return null;
  return {
    bits: 128,
    value: BigInt("0x" + words.map((w) => w.padStart(4, "0")).join("")),
  };
}

export function matchesRange(ip, cidr) {
  if (typeof cidr !== "string") return false;
  const [base, length, extra] = cidr.split("/");
  const network = address(base);
  const client = address(ip);
  if (
    !client ||
    client.bits !== network?.bits ||
    extra !== undefined ||
    !/^\d{1,3}$/.test(length) ||
    +length < 1 ||
    +length > client.bits
  )
    return false;
  const shift = BigInt(client.bits - Number(length));
  return network.value >> shift === client.value >> shift;
}

const rangeCache = new Map();

async function providerRanges(url) {
  const cached = rangeCache.get(url);
  if (cached && cached.until > Date.now()) return cached.ranges;
  rangeCache.set(url, { ranges: [], until: Date.now() + 60_000 });
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return [];
    const { prefixes } =
      url === rangeUrls.Amazonbot
        ? JSON.parse(
            (await response.text()).match(
              /<code[^>]*>(\{[^<]*"prefixes"[^<]*\})<\/code>/,
            )?.[1],
          )
        : await response.json();
    const ranges = prefixes.map(({ ipv4Prefix, ipv6Prefix }) => {
      const range = ipv4Prefix ?? ipv6Prefix;
      return range.includes("/")
        ? range
        : range + (ipv4Prefix ? "/32" : "/128");
    });
    rangeCache.set(url, { ranges, until: Date.now() + 3_600_000 });
    return ranges;
  } catch {
    return [];
  }
}

function endpointFor(value) {
  const url = new URL(value);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.pathname !== "/api/ingest/site-events" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw new Error("Invalid Pedicule endpoint.");
  return url.href;
}

async function deliver(endpoint, key, batch) {
  const body = JSON.stringify(batch);
  for (const delay of [0, 250, 750]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(3500),
        headers: {
          authorization: "Bearer " + key,
          "content-type": "application/json",
        },
        body,
      });
      await response.body?.cancel();
      if (response.ok) return true;
      if (response.status < 500 && ![408, 429].includes(response.status))
        return false;
    } catch {
      continue;
    }
  }
  return false;
}

const gaps = new Map();

async function collect(request, env, status, at) {
  const url = new URL(request.url);
  const { PEDICULE_HOSTNAME: hostname, PEDICULE_KEY: key } = env;
  if (
    url.hostname !== hostname ||
    !key ||
    !["GET", "HEAD"].includes(request.method)
  )
    return;
  const endpoint = endpointFor(env.PEDICULE_ENDPOINT);
  const event = normalizeLog(
    {
      id: crypto.randomUUID(),
      at,
      path: url.pathname + url.search,
      status,
      userAgent: request.headers.get("user-agent") ?? "",
      referer: request.headers.get("referer") ?? "",
    },
    hostname,
  );
  const scope = hostname + "/" + endpoint;
  if (!event && !gaps.has(scope)) return;
  if (
    event?.kind === "referral" &&
    !["", "document", null].includes(request.headers.get("sec-fetch-dest"))
  )
    return;
  if (
    event &&
    request.cf &&
    !request.cf.worker &&
    !request.headers.has("cf-worker") &&
    Object.hasOwn(rangeUrls, event.source)
  ) {
    const ip = request.headers.get("cf-connecting-ip");
    if (
      ip &&
      (await providerRanges(rangeUrls[event.source])).some((cidr) =>
        matchesRange(ip, cidr),
      )
    ) {
      event.confidence = "verified";
    }
  }
  const pending = gaps.get(scope);
  gaps.delete(scope);
  const accepted = await deliver(endpoint, key, {
    hostname,
    collection: "worker",
    events: event ? [event] : [],
    gaps: pending ? [pending] : [],
  });
  if (accepted) return;
  const current = gaps.get(scope);
  const count = (current?.count ?? 0) + (pending?.count ?? 0) + (event ? 1 : 0);
  gaps.set(scope, {
    id: pending?.id ?? current?.id ?? crypto.randomUUID(),
    at: pending?.at ?? current?.at ?? at,
    reason: "offline",
    count,
  });
}

const worker = {
  async fetch(request, env, ctx) {
    const at = new Date().toISOString();
    const response = await fetch(request, { redirect: "manual" });
    ctx.waitUntil(collect(request, env, response.status, at).catch(() => {}));
    return response;
  },
};

function logRecord(row, hostname) {
  if (row?.type === "summary") return null;
  const record = row?.type === "request" ? row.data : row;
  if (typeof record?.requestHostname !== "string")
    return normalizeLog(record, hostname);
  if (
    record.requestHostname !== hostname ||
    !["GET", "HEAD"].includes(record.requestMethod)
  )
    return null;
  return normalizeLog(
    {
      id: record.requestId,
      at: record.timestamp,
      path: record.requestPath,
      status: record.httpStatus,
      userAgent: record.clientUserAgent ?? "",
    },
    hostname,
  );
}

function logBatches(hostname, text) {
  validateHost(hostname);
  const batches = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let event;
    try {
      event = logRecord(JSON.parse(line), hostname);
    } catch {
      throw new Error("Invalid access log at line " + (index + 1));
    }
    if (!event) continue;
    if (batches.length === 0 || batches.at(-1).events.length === 100) {
      batches.push({ hostname, collection: "logs", events: [], gaps: [] });
    }
    batches.at(-1).events.push(event);
  }
  return batches.length === 1 ? batches[0] : batches;
}

const cli = globalThis.Bun && import.meta.main;
export default cli ? undefined : worker;

async function normalizeFile() {
  const [, , hostname, filename] = globalThis.Bun.argv;
  if (!hostname || !filename)
    throw new Error("Usage: bun worker.js example.com access.jsonl");
  const file =
    filename === "-" ? globalThis.Bun.stdin : globalThis.Bun.file(filename);
  const text = await file.text();
  globalThis.console.log(JSON.stringify(logBatches(hostname, text)));
}

if (cli) normalizeFile();
