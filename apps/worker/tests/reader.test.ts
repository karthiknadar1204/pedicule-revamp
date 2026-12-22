import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { Resolver } from "node:dns/promises";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decode, encode, AUTHORITATIVE_ANSWER, type Answer } from "dns-packet";
import { pageAuditInput, siteRead } from "@repo/contracts";
import { auditPage, readWebsite } from "../src/website";
import type { Network } from "../src/website/network";
import { verify } from "../src/website/proof";
import { audit } from "../src/website/audit";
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

let revision: "first" | "edited" | "moved" = "first";

function publication(path: string) {
  const edited = path === "/changed" && revision === "edited";
  const canonical = edited
    ? "https://other.site.example/guide?format=html"
    : path + "?plan=pro";
  const name =
    path === "/alias"
      ? "OldFocus"
      : path === "/product"
        ? "PixelEditor"
        : path === "/included"
          ? "Magnify"
          : "a photo editor";
  return `<html lang="en"><head><title>Photo editing guide</title>
  <link rel="canonical" href="${canonical}">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Article"}</script></head>
  <body><nav>Magnify</nav><article>
  <h1>How do I choose a photo editor?</h1>
  <p>Compare ${name} with other image editing tools to find the best available filters for landscape photography.</p>
  <p>${edited ? "Edited recommendation" : "Original recommendation"}</p>
  <a href="/photos?color=blue#top">More photos</a> <a href="/hidden">Private</a>
  <a href="http://127.0.0.1/">Local</a>
  <p hidden>Magnify</p><p style="display: none">OldFocus</p><script>Magnify()</script>
  <small hidden>Sponsored by Hidden</small>
  ${path === "/partial" ? "<p data-nosnippet>Magnify</p>" : ""}
  ${path === "/included" ? "<small>Sponsored by Demo Inc.</small>" : ""}
  </article></body></html>`;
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
  if (path === "/changed" && revision === "moved")
    return Response.redirect("https://" + www + "/final?plan=pro", 308);
  if (
    [
      "/changed",
      "/final",
      "/alias",
      "/product",
      "/included",
      "/without",
      "/partial",
      "/privacy",
      "/pages/55",
    ].includes(path)
  )
    return new Response(publication(path), { headers: html });
  if (path === "/header")
    return new Response(
      "<article><p>Sponsored content might be unsuitable. Before you pay for a placement, check whether the publication is credible.</p></article>",
      {
        headers: {
          ...html,
          Link: '</header?locale=es>; rel="canonical"',
          "Content-Language": "es",
        },
      },
    );
  if (path === "/noarchive")
    return new Response(publication(path), {
      headers: { ...html, "X-Robots-Tag": "noarchive" },
    });
  if (path === "/redirect-hidden")
    return Response.redirect("https://" + www + "/hidden", 307);
  if (path === "/render")
    return new Response(
      '<div id="root"></div><script src="/app.js"></script>',
      { headers: html },
    );
  if (path === "/paywall")
    return new Response(
      "<article><p>Sign in to read this article.</p></article>",
      { headers: html },
    );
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

function selected(path: string, owned: boolean) {
  return pageAuditInput.parse({
    url: "https://" + host + path,
    owned,
    company: "Magnify",
    aliases: ["OldFocus"],
    products: ["PixelEditor"],
    exclusions: [],
  });
}

test("16B inspects the article itself for an alias, a current name, a product or a verified omission", async () => {
  const old = await audit(network, selected("/alias", false));
  expect(old.articleStatus).toBe("correction");
  expect(old.articleEvidence).toContain("OldFocus");
  const mentioned = await audit(network, selected("/included", false));
  expect(mentioned).toMatchObject({
    articleStatus: "included",
    paidEvidence: "Sponsored by Demo Inc.",
  });
  const product = await audit(network, selected("/product", false));
  expect(product.articleStatus).toBe("included");
  expect(product.articleEvidence).toContain("PixelEditor");
  const omitted = await audit(network, selected("/without", false));
  expect(omitted).toMatchObject({
    articleStatus: "verified_omission",
    paidEvidence: null,
    sitemap: [],
  });
  expect(omitted.excerpt).not.toContain("Magnify");
  expect(omitted.excerpt).not.toContain("OldFocus");
  expect(
    (await audit(network, selected("/privacy", false))).articleStatus,
  ).toBe("outside_scope");
});

test("16B inaccessible and partial articles never become omissions", async () => {
  for (const [path, reason] of [
    ["/missing", "http_503"],
    ["/hidden", "robots_denied"],
    ["/restricted", "robots_denied"],
    ["/noarchive", "robots_denied"],
    ["/redirect-hidden", "robots_denied"],
    ["/unsafe", "private_destination"],
    ["/paywall", "restricted_content"],
    ["/stream", "too_large"],
  ] as const) {
    const result = await audit(network, selected(path, false));
    expect(result).toMatchObject({
      reason,
      articleStatus: "unknown",
      excerpt: null,
      score: null,
      fingerprint: null,
      paidEvidence: null,
    });
  }
  expect(
    await auditPage({ ...selected("/", false), url: "http://127.0.0.1/" }),
  ).toMatchObject({ status: "blocked", reason: "private_destination" });
  expect(hits).not.toContain(host + "/hidden");
  expect(privateRequests).toBe(0);
  expect(hits).not.toContain(www + "/hidden");
  expect(await audit(network, selected("/partial", false))).toMatchObject({
    articleStatus: "unknown",
    status: "incomplete",
    reason: "partial_content",
  });
  const rendered = await audit(network, selected("/render", false));
  expect(rendered).toMatchObject({
    articleStatus: "unknown",
    status: "incomplete",
    reason: "rendering_required",
    renderingRequired: true,
  });
  expect(rendered.checks.find((c) => c.key === "rendering")?.state).toBe(
    "fail",
  );
  expect(hits).not.toContain(host + "/app.js");
});

test("16C records canonical edits and a later redirect with bounded discovery and dated evidence", async () => {
  const input = selected("/changed?plan=pro", true);
  const first = await audit(network, input);
  expect(first).toMatchObject({
    status: "ready",
    httpStatus: 200,
    canonicalUrl: input.url,
    finalUrl: input.url,
    score: 100,
    title: "Photo editing guide",
    language: "en",
    internalLinks: ["https://" + host + "/photos?color=blue"],
  });
  expect(first.boundary).toContain("inventory incomplete");
  expect(first.sitemap).toHaveLength(50);
  expect(first.checks).toHaveLength(13);
  expect(first.checks.find((c) => c.key === "sitemap")?.state).toBe("unknown");
  expect(first.checks.every((c) => c.evidence.length > 0)).toBe(true);
  revision = "edited";
  const edited = await audit(network, input);
  expect(edited.fingerprint).not.toBe(first.fingerprint);
  expect(edited.excerpt).toContain("Edited recommendation");
  expect(edited.canonicalUrl).toBe(
    "https://other.site.example/guide?format=html",
  );
  expect(edited.checks.find((c) => c.key === "canonical")?.state).toBe("fail");
  expect(edited.score).toBeLessThan(100);
  expect(hits).not.toContain("other.site.example/guide");
  revision = "moved";
  const moved = await audit(network, input);
  const finalUrl = "https://" + www + "/final?plan=pro";
  expect(moved).toMatchObject({
    status: "ready",
    httpStatus: 200,
    originalUrl: input.url,
    finalUrl,
    canonicalUrl: finalUrl,
  });
  expect(moved.redirects).toMatchObject([
    {
      from: input.url,
      to: finalUrl,
      status: 308,
      observedAt: expect.any(String),
    },
  ]);
  expect(moved.checks.find((c) => c.key === "redirects")?.state).toBe("fail");
  expect(first.canonicalUrl).toBe(input.url);
  expect(first.excerpt).toContain("Original recommendation");
  expect(first.redirects).toHaveLength(0);
  const listed = await audit(network, selected("/pages/55", true));
  expect(listed.checks.find((c) => c.key === "sitemap")?.state).toBe("pass");
});

test("canonical and language headers are evidence, discussing sponsorship is not a disclosure", async () => {
  const page = await audit(network, selected("/header?locale=es", false));
  expect(page.canonicalUrl).toBe("https://" + host + "/header?locale=es");
  expect(page.language).toBe("es");
  expect(page.checks.find((c) => c.key === "canonical")?.state).toBe("pass");
  expect(page.paidEvidence).toBeNull();
});
