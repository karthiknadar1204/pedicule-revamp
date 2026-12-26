import { request as http } from "node:http";
import { request as https } from "node:https";
import { Readable } from "node:stream";
import { Resolver } from "node:dns/promises";
import { chromium, type Page, type Route } from "playwright-core";
import { guardedFetch, renderDocument } from "worker/website";
import type { SiteDesign } from "@repo/contracts";

const network: NonNullable<Parameters<typeof renderDocument>[3]> = {
  dns: new Resolver({ timeout: 1500, tries: 2 }),
  send: (destination, options) =>
    new Promise<Response>((resolve, reject) => {
      const headers = new Headers(options.headers);
      const host = headers.get("host");
      if (!host) return reject(new Error("Missing origin"));
      const request = destination.protocol === "https:" ? https : http;
      const req = request(
        destination,
        {
          agent: false,
          servername: new URL(destination.protocol + "//" + host).hostname,
          headers: Object.fromEntries(headers),
          signal: options.signal ?? undefined,
        },
        (res) => {
          const status = res.statusCode ?? 502;
          const body =
            status === 200
              ? (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>)
              : null;
          if (!body) res.destroy();
          resolve(
            new Response(body, {
              status,
              headers: Object.entries(res.headers).flatMap(([name, value]) =>
                value === undefined
                  ? []
                  : [[name, String(value)] as [string, string]],
              ),
            }),
          );
        },
      );
      req.on("error", reject);
      req.end();
    }),
};
export type Capture = { design: SiteDesign; image: string };

const formats: Record<string, RegExp> = {
  stylesheet: /^text\/css$/i,
  font: /^(?:font\/|application\/(?:font-|octet-stream))/i,
  image: /^image\/(png|gif|webp|jpeg|svg\+xml|avif|x-icon)$/i,
  script: /^(?:text|application)\/(?:javascript|ecmascript)$/i,
};

async function captureDocument<T>(
  site: string,
  url: string,
  exclusions: string[],
  viewport: { width: number; height: number },
  capture: (tab: Page, allowed: (url: URL) => boolean) => Promise<T>,
): Promise<T | null> {
  try {
    const doc = await renderDocument(site, url, exclusions, network);
    const browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
      chromiumSandbox: true,
      env: {},
      timeout: 6000,
      args: [
        "--disable-background-networking",
        "--disable-quic",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        "--host-resolver-rules=MAP * ~NOTFOUND",
      ],
    });
    const controller = new AbortController();

    const timeout = setTimeout(() => {
      controller.abort();
      void browser.close().catch(() => {});
    }, 24000);

    try {
      const context = await browser.newContext({
        serviceWorkers: "block",
        acceptDownloads: false,
        viewport,
        colorScheme: "light",
        reducedMotion: "reduce",
      });
      await context.routeWebSocket("**/*", (ws) => ws.close());
      const tab = await context.newPage();
      let requests = 0,
        remaining = 12_000_000;
      async function provide(route: Route) {
        const request = route.request();
        const target = new URL(request.url());
        if (request.method() !== "GET" || request.frame() !== tab.mainFrame())
          return route.abort();
        if (
          request.resourceType() === "document" &&
          !requests &&
          target.href === doc.page.href
        ) {
          requests++;
          return route.fulfill({
            body: doc.body,
            contentType: "text/html; charset=utf-8",
            headers: {
              "Content-Security-Policy":
                "default-src 'none'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; connect-src 'none'",
            },
          });
        }
        const format = formats[request.resourceType()];
        if (
          !format ||
          ++requests > 96 ||
          remaining <= 0 ||
          !doc.allowed(target)
        )
          return route.abort();
        const res = await guardedFetch(
          target,
          AbortSignal.any([controller.signal, AbortSignal.timeout(4500)]),
          network,
        );
        const type =
          res.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
        if (
          res.status !== 200 ||
          !res.body ||
          !format.test(type) ||
          Number(res.headers.get("content-length")) > remaining
        ) {
          await res.body?.cancel();
          return route.abort();
        }
        const chunks: Uint8Array[] = [];
        for await (const bytes of res.body) {
          remaining -= bytes.length;
          if (remaining < 0) return route.abort();
          chunks.push(bytes);
        }
        return route.fulfill({
          body: Buffer.concat(chunks),
          contentType: type,
        });
      }
      await context.route("**/*", (r) =>
        provide(r).catch(() => r.abort().catch(() => {})),
      );
      await tab.goto(doc.page.href, {
        waitUntil: "domcontentloaded",
        timeout: 9000,
      });
      await tab.waitForLoadState("load", { timeout: 3500 }).catch(() => {});
      await tab.evaluate(() =>
        Promise.race([
          document.fonts.ready.then(() => true),
          new Promise((resolve) => setTimeout(() => resolve(false), 1000)),
        ]),
      );
      return await capture(tab, doc.allowed);
    } finally {
      clearTimeout(timeout);
      controller.abort();
      await browser.close();
    }
  } catch {
    return null;
  }
}

export function captureSite(
  site: string,
  url: string,
  exclusions: string[],
): Promise<Capture | null> {
  return captureDocument(
    site,
    url,
    exclusions,
    { width: 1366, height: 900 },
    async (tab, allowed) => {
      const styles = await tab.evaluate(() => {
        const counts = new Map<string, number>();
        const fonts = new Set<string>();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const pixel = canvas.getContext("2d", { willReadFrequently: true })!;
        const palette = new Map<string, string | null>();
        for (const el of [
          document.body,
          ...Array.from(
            document.querySelectorAll(
              "header,main,nav,h1,h2,h3,p,a,button,section,footer,header span,h1 span,aside,mark,[role=button]",
            ),
          ).slice(0, 250),
        ]) {
          const rect = el.getBoundingClientRect();
          if (!rect.width || !rect.height) continue;
          const css = getComputedStyle(el);
          const font = css.fontFamily
            .split(",")[0]
            ?.replaceAll(/['"]/g, "")
            .trim();
          if (font && font.length < 90) fonts.add(font);
          for (const value of [
            css.color,
            css.backgroundColor,
            css.borderTopWidth !== "0px" ? css.borderTopColor : "",
          ]) {
            if (!value) continue;
            if (!palette.has(value)) {
              pixel.clearRect(0, 0, 1, 1);
              pixel.fillStyle = value;
              pixel.fillRect(0, 0, 1, 1);
              const data = pixel.getImageData(0, 0, 1, 1).data;
              palette.set(
                value,
                data[3]! < 120
                  ? null
                  : "#" +
                      [...data.slice(0, 3)]
                        .map((x) => x.toString(16).padStart(2, "0"))
                        .join(""),
              );
            }
            const color = palette.get(value);
            if (!color) continue;
            counts.set(color, (counts.get(color) ?? 0) + 1);
          }
        }
        const icon =
          document.querySelector<HTMLImageElement>(
            'header img,nav img,img[alt*="logo" i]',
          )?.src ??
          document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href;
        return {
          colors: [...counts]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10)
            .map(([key]) => key),
          fonts: [...fonts].slice(0, 5),
          logo: icon ?? null,
        };
      });
      const logo =
        styles.logo &&
        styles.logo.length < 2048 &&
        allowed(new URL(styles.logo))
          ? styles.logo
          : null;
      const image = await tab.screenshot({
        type: "jpeg",
        quality: 76,
        animations: "disabled",
        timeout: 3500,
      });
      return {
        design: { ...styles, logo, screenshot: true },
        image: image.toString("base64"),
      };
    },
  );
}

export function captureReference(
  site: string,
  path: string,
  exclusions: string[],
  viewport: { width: number; height: number },
) {
  const root = new URL(site);
  const folder = root.pathname.replace(/\/+$/, "");
  const url = new URL(
    folder && !path.startsWith(folder + "/") && path !== folder
      ? folder + path
      : path,
    root,
  );
  if (url.origin !== new URL(site).origin) return null;
  return captureDocument(site, url.href, exclusions, viewport, async (tab) => {
    const details = await tab.evaluate(() => ({
      title: document.title.slice(0, 300),
      heading:
        document.querySelector("h1")?.innerText.trim().slice(0, 500) ?? "",
      canonical:
        document
          .querySelector<HTMLLinkElement>("link[rel=canonical]")
          ?.href.slice(0, 1500) ?? null,
      overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      links: [
        ...new Set(
          Array.from(document.links)
            .filter((a) => a.origin === location.origin)
            .map((a) => a.pathname.slice(0, 512)),
        ),
      ].slice(0, 80),
    }));
    const image = await tab.screenshot({
      type: "png",
      animations: "disabled",
      timeout: 6000,
    });
    return { ...details, image: image.toString("base64") };
  });
}

export type RenderRequest =
  | { kind: "site"; args: Parameters<typeof captureSite> }
  | { kind: "reference"; args: Parameters<typeof captureReference> };
export type Reference = NonNullable<
  Awaited<ReturnType<typeof captureReference>>
>;

async function main() {
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) input += chunk;
  const request: RenderRequest = JSON.parse(input);
  const result =
    request.kind === "site"
      ? await captureSite(...request.args)
      : await captureReference(...request.args);
  process.stdout.write(JSON.stringify(result));
}
await main();
