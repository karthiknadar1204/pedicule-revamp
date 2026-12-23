import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { siteBatch, siteEvent, siteGap, type SiteBatch } from "@repo/contracts";
import worker, {
  cleanPath,
  matchesRange,
  normalizeLog,
} from "../collector/worker.js";

const hostname = "example.com";
const log = {
  id: "request-001",
  at: "2026-12-23T04:24:00.000Z",
  path: "/help/?utm_source=chatgpt.com&email=private%40example.com#section",
  status: 200,
};

test("log imports discard identifying fields and never elevate agent claims", () => {
  const row = {
    ...log,
    ip: "104.208.184.192",
    confidence: "verified",
    userAgent: "Mozilla/5.0 (compatible; ChatGPT-User/1.0)",
    referer: "https://claude.ai/chat/private",
    cookie: "session=private",
  };
  expect(normalizeLog(row, hostname)).toEqual({
    ...log,
    path: "/help",
    source: "ChatGPT-User",
    kind: "agent",
    confidence: "claimed",
  });
  expect(
    normalizeLog({ ...row, userAgent: "Googlebot/2.1" }, hostname),
  ).toMatchObject({
    kind: "crawler",
    source: "Googlebot",
    confidence: "claimed",
  });
  expect(
    normalizeLog({ ...row, userAgent: "curl/8.0" }, hostname),
  ).toMatchObject({
    kind: "automation",
    source: "Other automation",
    confidence: "claimed",
  });
  expect(
    normalizeLog({ ...log, userAgent: "PediculeBot/1.0" }, hostname),
  ).toBeNull();
  expect(
    normalizeLog({ ...log, path: "/", userAgent: "Google-Extended" }, hostname),
  ).toBeNull();
});

test("referral evidence uses the actual referring host or campaign before redaction", () => {
  expect(normalizeLog(log, hostname)).toMatchObject({
    path: "/help",
    source: "ChatGPT",
    kind: "referral",
    confidence: "observed",
  });
  expect(
    normalizeLog(
      { ...log, referer: "https://www.perplexity.ai/search/private" },
      hostname,
    ),
  ).toMatchObject({ source: "Perplexity", confidence: "observed" });
  for (const referer of [
    "https://notchatgpt.com",
    "https://claude.ai.evil.test",
    "https://chatgpt.com@evil.test",
    "https://example.org/?ref=chatgpt.com",
  ]) {
    expect(normalizeLog({ ...log, path: "/", referer }, hostname)).toBeNull();
  }
  for (const invalid of [
    { path: "//evil.test" },
    { path: "https://evil.test" },
    { id: "bad" },
    { status: 600 },
    { hostname: "evil.test" },
    { at: "tomorrow" },
    { at: "2026-02-30T00:00:00Z" },
  ]) {
    expect(() => normalizeLog({ ...log, ...invalid }, hostname)).toThrow();
  }
});

test("canonical paths redact identifiers while retaining the public page", () => {
  for (const [path, expected] of [
    ["/docs//start/../%61bout/?token=value#frag", "/docs/about"],
    ["/users/short/login", "/users/[redacted]/[redacted]"],
    ["/go/a%40b.test", "/go/[redacted]"],
    ["/verify/5beb12ee-e50d-4621-bc6f-b31891580732", "/verify/[redacted]"],
    ["/go/123456789", "/go/[redacted]"],
    ["/visit/192.0.2.1", "/visit/[redacted]"],
    ["/access_token/value", "/access_token/[redacted]"],
    ["/go/ped_site_abcdefghijklmnop", "/go/[redacted]"],
    ["/products/F%C3%A4hre", "/products/F%C3%A4hre"],
  ] as const) {
    expect(cleanPath(path)).toBe(expected);
    expect(cleanPath(expected)).toBe(expected);
  }
});

test("provider CIDRs match only valid addresses of the same family inside the range", () => {
  expect(matchesRange("104.208.184.207", "104.208.184.192/28")).toBe(true);
  expect(matchesRange("104.208.184.208", "104.208.184.192/28")).toBe(false);
  expect(
    matchesRange("2600:1f28:365:80ff::af", "2600:1f28:365:8000::/56"),
  ).toBe(true);
  expect(matchesRange("2600:1f28:365:8100::", "2600:1f28:365:8000::/56")).toBe(
    false,
  );
  expect(matchesRange("::1", "::1/128")).toBe(true);
  expect(matchesRange("::1", "0.0.0.1/32")).toBe(false);
  expect(matchesRange("300.0.0.1", "0.0.0.0/1")).toBe(false);
  expect(matchesRange("::1::2", "::1/64")).toBe(false);
  expect(matchesRange("127.0.0.1", "0.0.0.0/0")).toBe(false);
});

test("the Vercel request stream is filtered by hostname and method before export", async () => {
  const request = {
    timestamp: log.at,
    requestId: "request-abc",
    requestHostname: hostname,
    requestMethod: "GET",
    requestPath: "/help?code=private",
    httpStatus: 200,
    clientUserAgent: "OAI-SearchBot/1.0",
  };
  const input = [
    request,
    { ...request, requestHostname: "unrelated.example" },
    { ...request, requestMethod: "POST" },
  ]
    .map((data) => JSON.stringify({ type: "request", data }))
    .concat(JSON.stringify({ type: "summary", recordsReturned: 3 }))
    .join("\n");
  const cli = join(import.meta.dir, "../collector/worker.js");
  const proc = Bun.spawn([process.execPath, cli, hostname, "-"], {
    stdin: new Blob([input]),
    stdout: "pipe",
  });
  const output = await new Response(proc.stdout).text();
  expect(await proc.exited).toBe(0);
  expect(siteBatch.parse(JSON.parse(output)).events).toEqual([
    {
      id: request.requestId,
      at: new Date(log.at).toISOString(),
      status: 200,
      path: "/help",
      kind: "crawler",
      source: "OAI-SearchBot",
      confidence: "claimed",
    },
  ]);
});

test("the standalone Bun command emits bounded batches without raw log data", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pedicule-"));
  const path = join(directory, "access.jsonl");
  const cli = join(import.meta.dir, "../collector/worker.js");
  try {
    const rows = Array.from({ length: 101 }, (_, i) =>
      JSON.stringify({
        ...log,
        id: "request-" + i,
        userAgent: "Mozilla/5.0",
        clientIp: "192.0.2.2",
      }),
    );
    await Bun.write(path, rows.join("\n"));
    const proc = Bun.spawn([process.execPath, cli, hostname, path], {
      stdout: "pipe",
    });
    const output = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    expect(output).not.toMatch(/private|Mozilla|192\.0\.2\.2/);
    const batches = JSON.parse(output) as SiteBatch[];
    expect(
      batches.map((batch) => siteBatch.parse(batch).events.length),
    ).toEqual([100, 1]);
    for (const batch of batches) {
      expect(batch.collection).toBe("logs");
      expect(JSON.stringify(batch).length).toBeLessThanOrEqual(96 * 1024);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a live origin keeps its page responses through outages and the next delivery reports the loss", async () => {
  const pending: Promise<void>[] = [];
  const batches: SiteBatch[] = [];
  const auth: (string | null)[] = [];
  const origin = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const found = new URL(request.url).pathname === "/help/";
      return new Response(found ? "Help page" : "Missing page", {
        status: found ? 200 : 404,
      });
    },
  });
  const receiver = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (
        request.method !== "POST" ||
        new URL(request.url).pathname !== "/api/ingest/site-events"
      )
        return new Response(null, { status: 404 });
      auth.push(request.headers.get("authorization"));
      batches.push((await request.json()) as SiteBatch);
      return new Response(null, { status: batches.length <= 3 ? 503 : 202 });
    },
  });
  const env = {
    PEDICULE_HOSTNAME: origin.url.hostname,
    PEDICULE_ENDPOINT: new URL("/api/ingest/site-events", receiver.url).href,
    PEDICULE_KEY: crypto.randomUUID(),
  };
  const ctx = {
    waitUntil(task: Promise<void>) {
      pending.push(task);
    },
  };
  const request = (path: string) =>
    new Request(new URL(path, origin.url), {
      headers: {
        "user-agent": "ChatGPT-User/1.0",
        "cf-connecting-ip": "104.208.184.192",
        "x-forwarded-for": "104.208.184.192",
        cookie: "s=private",
      },
    });
  try {
    const page = await worker.fetch(request(log.path), env, ctx);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("Help page");
    await Promise.all(pending);
    expect(batches).toHaveLength(3);
    expect(batches[0]).toEqual(batches[1]);
    expect(batches[1]).toEqual(batches[2]);
    expect(siteEvent.parse(batches[0]?.events[0])).toMatchObject({
      kind: "agent",
      source: "ChatGPT-User",
      confidence: "claimed",
      path: "/help",
      status: 200,
    });
    const missing = await worker.fetch(
      request("/missing?token=private"),
      env,
      ctx,
    );
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe("Missing page");
    await Promise.all(pending);
    expect(batches).toHaveLength(4);
    expect(batches[3]?.collection).toBe("worker");
    expect(siteGap.parse(batches[3]?.gaps[0])).toMatchObject({
      reason: "offline",
      count: 1,
    });
    expect(siteEvent.parse(batches[3]?.events[0])).toMatchObject({
      path: "/missing",
      status: 404,
    });
    expect(auth.every((value) => value === "Bearer " + env.PEDICULE_KEY)).toBe(
      true,
    );
    expect(JSON.stringify(batches)).not.toMatch(/private|104\.208|utm_source/);
    await worker.fetch(
      request(log.path),
      { ...env, PEDICULE_HOSTNAME: "other.example" },
      ctx,
    );
    await worker.fetch(
      request(log.path),
      { ...env, PEDICULE_ENDPOINT: receiver.url.href },
      ctx,
    );
    await Promise.all(pending);
    expect(batches).toHaveLength(4);
  } finally {
    await origin.stop(true);
    await receiver.stop(true);
  }
});

test("the collector refuses to forward the bearer key or events through redirects", async () => {
  const received: string[] = [];
  const tasks: Promise<void>[] = [];
  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      received.push(path);
      return path === "/api/ingest/site-events"
        ? Response.redirect(new URL("/elsewhere", request.url), 307)
        : new Response("OK");
    },
  });
  try {
    const response = await worker.fetch(
      new Request(new URL(log.path, site.url)),
      {
        PEDICULE_HOSTNAME: site.url.hostname,
        PEDICULE_ENDPOINT: new URL("/api/ingest/site-events", site.url).href,
        PEDICULE_KEY: crypto.randomUUID(),
      },
      {
        waitUntil(promise) {
          tasks.push(promise);
        },
      },
    );
    expect(await response.text()).toBe("OK");
    await Promise.all(tasks);
    expect(received).toEqual(["/help/", "/api/ingest/site-events"]);
  } finally {
    await site.stop(true);
  }
});
