import { Resolver } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";
import robotsParser from "robots-parser";
import { chromium, type Page } from "playwright-core";
import { insideWebsite, normalizeWebsite } from "@repo/contracts";

const agent = "PediculeBot";
const formats: Record<string, RegExp> = {
  document: /^text\/html$/,
  stylesheet: /^text\/css$/,
  font: /^(?:font\/(?:woff2?|ttf|otf)|application\/(?:font-woff|octet-stream))$/,
  image: /^image\/(?:jpeg|png|gif|webp|avif|svg\+xml)$/,
};

export function publicAddress(address: string) {
  const ip = ipaddr.parse(address);
  return (
    ip.range() === "unicast" &&
    (ip.kind() === "ipv4" || ip.toByteArray()[0]! >> 5 === 1)
  );
}

async function address(host: string) {
  const dns = new Resolver({ timeout: 2000, tries: 2 });
  const answers = await Promise.allSettled([
    dns.resolve4(host),
    dns.resolve6(host),
  ]);
  const ips = answers.flatMap((result) =>
    result.status === "fulfilled" ? result.value : [],
  );
  if (!ips[0] || !ips.every(publicAddress))
    throw new Error("Preview requires public DNS");
  return ips[0];
}

function network(ip: string, signal: AbortSignal) {
  let remaining = 18_000_000;
  let requests = 64;
  return async (url: URL, kind: string) => {
    if (--requests < 0 || remaining <= 0)
      throw new Error("Preview resource limit");
    const protocol = url.protocol === "https:" ? https : http;
    const stream = await new Promise<http.IncomingMessage>(
      (resolve, reject) => {
        protocol
          .get(
            {
              hostname: ip,
              servername: url.hostname,
              agent: false,
              signal,
              headers: {
                Host: url.host,
                "User-Agent": agent + "/1.0",
                "Accept-Encoding": "identity",
              },
              path: url.pathname + url.search,
            },
            resolve,
          )
          .on("error", reject);
      },
    );
    try {
      if (kind === "robots" && [404, 410].includes(stream.statusCode ?? 0))
        return { body: Buffer.alloc(0), contentType: "text/plain" };
      const contentType =
        stream.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() ??
        "";
      if (
        stream.statusCode !== 200 ||
        !(kind === "robots"
          ? contentType === "text/plain"
          : formats[kind]?.test(contentType))
      )
        throw new Error("Unexpected preview resource");
      if (
        (kind === "document" || kind === "image") &&
        /noarchive|noindex|noimageindex|none/i.test(
          String(stream.headers["x-robots-tag"]),
        )
      )
        throw new Error("Page excludes previews");
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of stream) {
        remaining -= chunk.length;
        length += chunk.length;
        if (remaining < 0 || length > (kind === "robots" ? 512_000 : 3_000_000))
          throw new Error("Preview resource too large");
        chunks.push(chunk);
      }
      return { body: Buffer.concat(chunks, length), contentType };
    } finally {
      stream.destroy();
    }
  };
}

export function allowedResource(
  page: URL,
  raw: string,
  kind: string,
  site: string,
  exclusions: string[],
) {
  const resource = URL.parse(raw);
  if (
    !resource ||
    !Object.hasOwn(formats, kind) ||
    resource.origin !== page.origin ||
    resource.username ||
    resource.password ||
    raw.length > 2048
  )
    return false;
  if (kind === "document") return raw === page.href;
  if (!insideWebsite(site, raw)) return false;
  const path = decodeURIComponent(resource.pathname)
    .toLowerCase()
    .replace(/\/{2,}/g, "/");
  if (
    /\/(?:api|auth|admin|billing|cart|checkout|logout|sign-?out)(?:\/|$)/i.test(
      path,
    )
  )
    return false;
  return !exclusions.some((entry) => {
    const url = URL.parse(entry.replace(/\*$/, ""), page.origin);
    if (!url) return true;
    const excluded = decodeURIComponent(url.pathname)
      .toLowerCase()
      .replace(/\/+$/, "");
    return path === excluded || path.startsWith(excluded + "/");
  });
}

export function publicCover(page: URL, declared: string, images: string[]) {
  const cover = normalizeWebsite(declared);
  if (
    !cover ||
    cover.protocol !== "https:" ||
    cover.href !== declared ||
    cover.hostname.replace(/^www\./, "") ===
      page.hostname.replace(/^www\./, "") ||
    !insideWebsite(cover.origin, declared) ||
    !images.includes(declared)
  )
    return null;
  return cover;
}

async function loadCover(tab: Page, page: URL, signal: AbortSignal) {
  const { declared, images } = await tab.evaluate(() => ({
    declared:
      document
        .querySelector('head meta[property="og:image" i]')
        ?.getAttribute("content") ?? "",
    images: Array.from(document.images)
      .filter(
        (image) =>
          !image.naturalWidth && image.getBoundingClientRect().width >= 128,
      )
      .map((image) => image.src),
  }));
  const cover = publicCover(page, declared, images);
  if (!cover) return;
  const read = network(
    await address(cover.hostname),
    AbortSignal.any([signal, AbortSignal.timeout(5500)]),
  );
  const robots = new URL("/robots.txt", cover);
  const rules = robotsParser(
    robots.href,
    (await read(robots, "robots")).body.toString(),
  );
  if (!rules.isAllowed(cover.href, agent) || rules.getCrawlDelay(agent)) return;
  const { contentType, body } = await read(cover, "image");
  if (contentType === "image/svg+xml") return;
  await tab.evaluate(
    async ({ source, data }) => {
      const image = Array.from(document.images).find(
        (i) =>
          i.src === source &&
          !i.naturalWidth &&
          i.getBoundingClientRect().width >= 128,
      );
      if (!image) return;
      image.removeAttribute("srcset");
      image.src = data;
      await image.decode();
    },
    {
      source: cover.href,
      data: "data:" + contentType + ";base64," + body.toString("base64"),
    },
  );
}

export async function renderPage(
  raw: string,
  site: string,
  exclusions: string[],
) {
  const page = normalizeWebsite(raw);
  if (!page || page.href !== raw || !insideWebsite(site, raw))
    throw new Error("Preview outside site");
  const signal = AbortSignal.timeout(20000);
  const read = network(await address(page.hostname), signal);
  const robots = new URL("/robots.txt", page);
  const rules = robotsParser(
    robots.href,
    (await read(robots, "robots")).body.toString(),
  );
  if (!rules.isAllowed(page.href, agent) || rules.getCrawlDelay(agent))
    throw new Error("Preview restricted by website");
  const document = await read(page, "document");
  const browser = await chromium.launch({
    chromiumSandbox: true,
    timeout: 8000,
    args: [
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--proxy-server=http://blocked.invalid:80",
      "--proxy-bypass-list=<-loopback>",
    ],
    env: Object.fromEntries(
      ["HOME", "PATH", "TMPDIR", "LANG"].flatMap((k) =>
        process.env[k] ? [[k, process.env[k]!]] : [],
      ),
    ),
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      javaScriptEnabled: false,
      serviceWorkers: "block",
      offline: true,
      acceptDownloads: false,
      reducedMotion: "reduce",
    });
    let started = false;
    await context.route("**/*", async (route) => {
      try {
        const request = route.request();
        const kind = request.resourceType();
        const url = request.url();
        if (
          request.method() !== "GET" ||
          !allowedResource(page, url, kind, site, exclusions) ||
          !rules.isAllowed(url, agent)
        )
          return await route.abort();
        if (kind === "document") {
          if (started) return await route.abort();
          started = true;
          return await route.fulfill({
            ...document,
            headers: {
              "Content-Security-Policy":
                "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'",
            },
          });
        }
        await route.fulfill(await read(new URL(url), kind));
      } catch {
        await route.abort().catch(() => undefined);
      }
    });
    const tab = await context.newPage();
    await tab.goto(page.href, { waitUntil: "load", timeout: 15000 });
    const robotsMeta = await tab
      .locator('meta[name="robots" i],meta[name="pediculebot" i]')
      .evaluateAll((elements) =>
        elements.map((el) => el.getAttribute("content")).join(),
      );
    if (
      /\b(?:noarchive|noindex|noimageindex|none)\b/i.test(robotsMeta) ||
      tab.url() !== page.href
    )
      throw new Error("Page excludes previews");
    await loadCover(tab, page, signal).catch(() => undefined);
    const image = await tab.screenshot({
      type: "jpeg",
      quality: 80,
      animations: "disabled",
      timeout: 4500,
    });
    if (image.length < 8000 || image.length > 1_000_000)
      throw new Error("Unusable screenshot");
    return image;
  } finally {
    await browser.close();
  }
}
