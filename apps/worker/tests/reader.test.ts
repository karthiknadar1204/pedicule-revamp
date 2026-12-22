import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { Resolver } from "node:dns/promises";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decode, encode, AUTHORITATIVE_ANSWER, type Answer } from "dns-packet";
import { siteRead } from "@repo/contracts";
import { readWebsite } from "../src/website";
import type { Network } from "../src/website/network";
import { verify } from "../src/website/proof";
import { read } from "../src/website/reader";

const host = "site.example";
const www = "www." + host;
const address = "216.198.79.1";
const token = "pedicule=" + crypto.randomUUID();
const local = "127.0.0.1";
const authority = createSocket("udp4");
const dns = new Resolver({ timeout: 500, tries: 1 });
const hits: string[] = [];
const destinations: string[] = [];
let txt: string | null = token;
let file: string | null = token;
let secure: Bun.Server<undefined>;
let privateServer: Bun.Server<undefined>;
let privateRequests = 0;
let cert: string;

function resolve(type: string, name: string): Answer[] {
  if (type === "TXT" && name === "_pedicule." + host && txt)
    return [{ name, type, data: txt }];
  if (type === "A")
    return [
      { name, type, data: name === "private.site.example" ? local : address },
    ];
  if (type === "AAAA" && name === "mixed.site.example")
    return [{ name, type, data: "::1" }];
  return [];
}

function handler(request: Request) {
  const path = new URL(request.url).pathname;
  const hostname = request.headers.get("host");
  hits.push(hostname + path);
  if (path === "/robots.txt")
    return new Response("User-agent: PediculeBot\nDisallow: /hidden\n");
  if (path === "/.well-known/pedicule-verification.txt") {
    if (hostname === host)
      return Response.redirect("https://" + www + path, 308);
    return file
      ? new Response(file + "\n")
      : new Response(null, { status: 404 });
  }
  if (path === "/sitemap.xml") {
    const locations = [
      ...Array.from({ length: 56 }, (_, i) => "/pages/" + i),
      "/hidden",
      "https://other.site.example/",
    ];
    return new Response(
      "<urlset>" +
        locations
          .reverse()
          .map((value) => "<url><loc>" + value + "</loc></url>")
          .join("") +
        "</urlset>",
      { headers: { "Content-Type": "application/xml" } },
    );
  }
  if (path === "/redirect")
    return Response.redirect("https://" + www + "/", 308);
  if (path === "/unsafe")
    return Response.redirect("https://private.site.example/", 301);
  if (path === "/loop") return Response.redirect("https://" + host + path, 302);
  if (path === "/missing")
    return new Response("Not available", { status: 503 });
  if (path === "/unsupported") return Response.json({ ok: false });
  const html = { "Content-Type": "text/html; charset=utf-8" };
  if (path === "/large")
    return new Response("x".repeat(1024 ** 2 + 1), { headers: html });
  if (path === "/stream") {
    let count = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(64 * 1024));
        if (++count === 17) controller.close();
      },
    });
    return new Response(stream, { headers: html });
  }
  if (path === "/sparse")
    return new Response("<html><body>Incomplete</body></html>", {
      headers: html,
    });
  if (path === "/restricted")
    return new Response('<meta name="robots" content="nosnippet">', {
      headers: html,
    });
  return new Response(
    `<html lang="en"><head><title>Studio</title><meta name="description" content="Design &amp; Research"><link rel="canonical" href="/company"></head>
    <body><h1>New work</h1><p>Visible copy.</p><p hidden>Private</p>
    <script>throw Error("script")</script><p data-nosnippet>Excluded</p></body></html>`,
    { headers: html },
  );
}

beforeAll(async () => {
  authority.on("message", (data, from) => {
    const { id, questions } = decode(data);
    const answers = questions?.flatMap(({ name, type }) => resolve(type, name));
    authority.send(
      encode({
        type: "response",
        flags: AUTHORITATIVE_ANSWER,
        id,
        questions,
        answers,
      }),
      from.port,
      from.address,
    );
  });
  authority.bind(0, local);
  await once(authority, "listening");
  dns.setServers([local + ":" + authority.address().port]);
  const directory = mkdtempSync(join(tmpdir(), "pedicule-tls-"));
  try {
    const key = join(directory, "key.pem");
    const crt = join(directory, "cert.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=" + host,
        "-addext",
        "subjectAltName=DNS:" +
          host +
          ",DNS:" +
          www +
          ",DNS:private.site.example,DNS:mixed.site.example",
        "-keyout",
        key,
        "-out",
        crt,
      ],
      { stdio: "ignore" },
    );
    cert = readFileSync(crt, "utf8");
    secure = Bun.serve({
      hostname: local,
      port: 0,
      tls: { cert, key: readFileSync(key) },
      fetch: handler,
    });
    privateServer = Bun.serve({
      hostname: local,
      port: 0,
      tls: { cert, key: readFileSync(key) },
      fetch() {
        privateRequests++;
        return new Response("private");
      },
    });
  } finally {
    rmSync(directory, { recursive: true });
  }
});

afterAll(async () => {
  authority.close();
  await secure?.stop(true);
  await privateServer?.stop(true);
});

const network: Network = {
  dns,
  send(destination, options) {
    destinations.push(destination.hostname);
    const server = destination.hostname === address ? secure : privateServer;
    const url = new URL(destination);
    url.host = server.url.host;
    return fetch(url, { ...options, tls: { ...options.tls, ca: cert } });
  },
};

test("public redirects use pinned IPs, preserve TLS hostname and filter private page text and sitemap paths", async () => {
  const result = siteRead.parse(
    await read(network, "https://" + host + "/redirect"),
  );
  expect(result).toMatchObject({
    status: "redirected",
    originalUrl: "https://" + host + "/redirect",
    finalUrl: "https://" + www + "/",
    name: "Studio",
    language: "en",
    description: "Design & Research",
    canonicalUrl: "https://" + www + "/company",
    headings: ["New work"],
    excerpt: "New work Visible copy.",
  });
  expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(result.candidates).toHaveLength(50);
  expect(
    result.candidates.every((url) =>
      url.startsWith("https://" + www + "/pages/"),
    ),
  ).toBe(true);
  expect(hits).toContain(www + "/");
  expect(destinations.every((ip) => ip === address)).toBe(true);
  const invalid = await read(network, "https://other.site.example/");
  expect(invalid.status).toBe("unreadable");
  expect(hits).not.toContain("other.site.example/robots.txt");
});

test("private endpoints receive no request via redirect, literal, DNS or mixed DNS answers", async () => {
  for (const url of [
    "https://" + host + "/unsafe",
    "https://mixed.site.example/",
    "https://private.site.example/",
  ]) {
    expect(await read(network, url)).toMatchObject({
      status: "blocked",
      reason: "private_destination",
    });
  }
  for (const url of [
    "http://127.1",
    "http://2130706433",
    "https://[::ffff:127.0.0.1]/",
    "https://[fc00::1]/",
    "http://169.254.169.254/",
    "http://example.org:8080",
    "https://user:password@site.example/",
    "file:///etc/hosts",
  ]) {
    expect((await readWebsite(url)).status).toBe("blocked");
  }
  expect(privateRequests).toBe(0);
  expect(destinations).not.toContain(local);
});

test("robots, missing metadata, response type, size and server failures keep distinct states", async () => {
  for (const [path, status, reason] of [
    ["hidden", "blocked", "robots_denied"],
    ["restricted", "blocked", "robots_denied"],
    ["loop", "blocked", "redirect_limit"],
    ["sparse", "incomplete", "missing_metadata"],
    ["missing", "unreadable", "http_503"],
    ["large", "unreadable", "too_large"],
    ["stream", "unreadable", "too_large"],
    ["unsupported", "unreadable", "unsupported_type"],
  ]) {
    expect(await read(network, "https://" + host + "/" + path)).toMatchObject({
      status,
      reason,
    });
  }
  expect(hits).not.toContain(host + "/hidden");
});

test("TXT proof must exactly match one challenge on the requested hostname", async () => {
  const proof = { hostname: host, method: "dns" as const, value: token };
  expect(await verify(network, proof)).toBe("valid");
  expect(await verify(network, { ...proof, hostname: www })).toBe("missing");
  expect(await verify(network, { ...proof, value: "another" })).toBe("missing");
  txt = token + "-extra";
  expect(await verify(network, proof)).toBe("missing");
  txt = null;
  expect(await verify(network, proof)).toBe("missing");
});

test("file proof requires TLS, exact content, and no redirects, and can be withdrawn", async () => {
  const proof = { hostname: www, method: "file" as const, value: token };
  expect(await verify(network, proof)).toBe("valid");
  expect(await verify(network, { ...proof, hostname: host })).toBe("missing");
  expect(await verify(network, { ...proof, value: "different" })).toBe(
    "missing",
  );
  file = null;
  expect(await verify(network, proof)).toBe("missing");
});
