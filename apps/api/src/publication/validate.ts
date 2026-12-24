import { checkContents } from "./contents";
import { chromium, type Page } from "playwright-core";
import { z } from "zod";
import type { Designer, Proposal, Reader } from "./design";
import { PreviewError, type Sandbox } from "./sandbox";

const judgment = z.strictObject({
  problems: z.array(z.string()),
  summary: z.string(),
});
const clean = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\s\u00a0]+/gu, " ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase()
    .trim();

async function inspect(page: Page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const root = document.documentElement;
    const text = document.body.innerText;
    const links = [
      ...document.querySelectorAll<HTMLAnchorElement>("a[href]"),
    ].map((a) => a.href);
    const clipped = [...document.querySelectorAll("h1,h2,h3,p,button,li")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || el.closest('[aria-hidden="true"]'))
          return false;
        return (
          r.left < -2 ||
          r.right > root.clientWidth + 2 ||
          (el.scrollWidth > el.clientWidth + 2 &&
            getComputedStyle(el).overflowX === "hidden")
        );
      })
      .map((el) => el.textContent?.trim().slice(0, 85))
      .slice(0, 6);
    const style = getComputedStyle(document.body);
    return {
      text,
      links,
      sidebar: Array.from(
        document.querySelectorAll<HTMLAnchorElement>("aside a[href]"),
      )
        .filter((a) => a.getClientRects().length)
        .map((a) => ({ href: a.href, text: a.innerText })),
      alternates: Array.from(
        document.querySelectorAll<HTMLLinkElement>(
          'link[rel="alternate"][type][href]',
        ),
      ).map((a) => a.href),
      clipped,
      title: document.title,
      canonicals: Array.from(
        document.querySelectorAll<HTMLLinkElement>(
          'link[rel="canonical"][href]',
        ),
        (link) => link.href,
      ),
      heading: document.querySelector("h1")?.textContent,
      width: root.scrollWidth,
      height: root.scrollHeight,
      fonts: style.fontFamily,
      broken: [...document.images]
        .filter(
          (img) =>
            img.complete &&
            !img.naturalWidth &&
            img.width > 0 &&
            img.src.startsWith(location.origin),
        )
        .map((img) => new URL(img.currentSrc || img.src).pathname),
      colors: [style.color, style.backgroundColor],
      styles: document.styleSheets.length,
      anchors: [...document.querySelectorAll("[id]")].map((node) => node.id),
    };
  });
}

async function shot(page: Page) {
  const bytes = await page.screenshot({
    type: "jpeg",
    quality: 84,
    fullPage: true,
    animations: "disabled",
    timeout: 16000,
  });
  if (bytes.length > 4000000)
    throw new PreviewError("VISUAL_REVIEW", "The rendered page is too large.");
  return bytes.toString("base64");
}

export async function renderPage(
  box: Sandbox,
  job: Reader,
  proposal: Proposal,
) {
  const origin = new URL(job.brief.destination ?? job.site).origin;
  const cache = new Map<string, ReturnType<Sandbox["read"]>>();
  function resource(path: string) {
    if (cache.size > 110)
      throw new PreviewError("VISUAL_REVIEW", "Too many resources.");
    if (!cache.has(path)) cache.set(path, box.read(path));
    return cache.get(path)!;
  }
  async function waitForServer() {
    let started = false;
    for (let i = 0; i < 18; i++) {
      const response = await box.read(proposal.path).catch(() => null);
      if (response) {
        cache.set(proposal.path, Promise.resolve(response));
        started = true;
        break;
      }
      await Bun.sleep(500);
    }
    if (!started)
      throw new PreviewError(
        "BUILD_FAILED",
        "The production server did not start.",
      );
  }
  await waitForServer();
  const browser = await chromium.launch({
    chromiumSandbox: true,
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
      javaScriptEnabled: false,
      serviceWorkers: "block",
      offline: true,
      viewport: { width: 1440, height: 1000 },
    });
    let bytes = 0;
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (
        url.origin !== origin ||
        !["document", "stylesheet", "image", "font"].includes(
          request.resourceType(),
        ) ||
        request.method() !== "GET" ||
        bytes > 32000000
      )
        return route.abort();
      try {
        const response = await resource(url.pathname + url.search);
        bytes += response.body.length;
        await route.fulfill({
          status: response.status,
          contentType: response.contentType,
          body: response.body,
        });
      } catch {
        await route.abort().catch(() => undefined);
      }
    });
    const page = await context.newPage();
    async function visit(path: string) {
      const response = await page.goto(origin + path, {
        waitUntil: "load",
        timeout: 40000,
      });
      if (response?.status() !== 200)
        throw new PreviewError(
          "VISUAL_REVIEW",
          "No public page at " + path + " (" + response?.status() + ").",
        );
      const state = await inspect(page);
      if (
        !state.heading ||
        !state.title ||
        !state.styles ||
        state.height > 20000
      )
        throw new PreviewError(
          "VISUAL_REVIEW",
          "Missing title, heading, or styles, or page too tall at " + path,
        );
      return state;
    }
    const issues: string[] = [];
    const newTemplate = Object.keys(proposal.setup).length > 0;
    function checkCanonical(path: string, links: string[]) {
      if (!newTemplate) return;
      const live = new URL(job.site);
      const link = links.length === 1 && links[0] ? new URL(links[0]) : null;
      if (
        !link ||
        link.pathname !== path ||
        link.search ||
        link.hash ||
        link.protocol !== live.protocol ||
        link.port !== live.port ||
        link.username ||
        link.password ||
        link.hostname.replace(/^www\./i, "") !==
          live.hostname.replace(/^www\./i, "")
      )
        issues.push(
          "Set a single public canonical URL for " +
            path +
            " on the website domain.",
        );
    }
    async function checkAlternates(urls: string[]) {
      if (!newTemplate) return;
      for (const link of urls) {
        const url = new URL(link);
        if (url.origin !== origin) continue;
        const alternate = await resource(url.pathname + url.search);
        if (alternate.status !== 200)
          issues.push(
            "Remove unsupported alternate " +
              url.pathname +
              " and use real native canonical, title and description metadata.",
          );
      }
    }
    const checks = ["Production build"];
    if (proposal.index) {
      const listing = await visit(proposal.index);
      checkCanonical(proposal.index, listing.canonicals);
      await checkAlternates(listing.alternates);
      if (
        !listing.links.some(
          (url) =>
            new URL(url).origin === origin &&
            new URL(url).pathname === proposal.path,
        )
      )
        issues.push("Missing article link on " + proposal.index);
      const map = await resource("/sitemap.xml");
      if (map.status !== 200 || !map.body.toString().includes(proposal.path))
        issues.push("Published path is absent from the sitemap.");
      checks.push("Listing and sitemap");
    }
    const ref = await visit(proposal.reference);
    const example = await page.screenshot({
      type: "jpeg",
      quality: 80,
      fullPage: !proposal.index,
    });
    if (proposal.path === proposal.reference && !proposal.index) {
      const original = job.brief.research?.details?.plan?.passage;
      if (!original || !clean(ref.text).includes(clean(original)))
        throw new PreviewError(
          "MISSING_PASSAGE",
          "The original passage is absent on the public page.",
        );
      cache.clear();
      bytes = 0;
      await box.build(proposal.files);
      await waitForServer();
    }
    const desktop = await visit(proposal.path);
    checkCanonical(proposal.path, desktop.canonicals);
    if (
      desktop.fonts !== ref.fonts ||
      desktop.colors.join() !== ref.colors.join()
    )
      issues.push(
        "Page body typography or theme differs from the reference page.",
      );
    const links = new Set<string>();
    for (const link of desktop.links) {
      const url = new URL(link);
      if (!["http:", "https:", "tel:", "mailto:"].includes(url.protocol))
        issues.push("Invalid link type.");
      if (url.origin !== origin) continue;
      if (
        url.pathname === proposal.path &&
        url.hash &&
        !desktop.anchors.includes(decodeURIComponent(url.hash.slice(1)))
      )
        issues.push("Missing section " + url.hash);
      if (
        url.pathname !== proposal.path &&
        !url.search &&
        !/^\/(?:api|auth|sign-|login|checkout|account|dashboard|billing)/.test(
          url.pathname,
        )
      )
        links.add(url.pathname);
    }
    if (links.size > 50)
      throw new PreviewError(
        "VISUAL_REVIEW",
        "More than 50 links on the page.",
      );
    for (const path of links) {
      const r = await resource(path);
      if (r.status < 200 || r.status >= 400)
        issues.push("Broken internal link " + path + " (" + r.status + ")");
    }
    await checkAlternates(desktop.alternates);
    if (newTemplate) {
      const destinations = desktop.sidebar
        .map((link) => new URL(link.href))
        .filter((url) => !url.hash);
      if (
        destinations.some((url) => url.pathname === proposal.path) ||
        !destinations.some(
          (url) =>
            url.origin === origin &&
            ![proposal.index, proposal.path].includes(url.pathname),
        )
      )
        issues.push(
          "Use a useful product benefit and the supplied relative productPath as the sidebar link. Remove self links, developer labels and links back to the article listing.",
        );
    }
    if (newTemplate && !(await checkContents(page, false)))
      issues.push(
        "The desktop contents must link to each article heading, include a product link and stay pinned while scrolling.",
      );
    const wide = await shot(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await visit(proposal.path);
    if (newTemplate && !(await checkContents(page, true)))
      issues.push("Hide the contents sidebar on mobile.");
    if (newTemplate) checks.push("Responsive table of contents");
    for (const [layout, width] of [
      [desktop, 1440],
      [mobile, 390],
    ] as const) {
      if (layout.width > width + 1 || layout.clipped.length)
        issues.push("Overflow at " + width + "px " + layout.clipped.join(", "));
      if (layout.broken.length)
        issues.push(
          "Broken image at " + width + "px: " + layout.broken.join(", "),
        );
      if (
        !proposal.expected.every((value) =>
          clean(layout.text).includes(clean(value)),
        )
      )
        issues.push("Reviewed text is absent or changed at " + width + "px");
    }
    if (issues.length)
      throw new PreviewError("VISUAL_REVIEW", issues.join("\n").slice(0, 1200));
    const small = await shot(page);
    checks.push(
      "Desktop 1440px",
      "Mobile 390px",
      links.size + " internal links",
      "Rendered copy",
    );
    if ((await resource(proposal.path)).static)
      checks.push("Pre-rendered HTML");
    return {
      wide,
      small,
      checks,
      example: example.toString("base64"),
      sidebar: desktop.sidebar,
    };
  } finally {
    await browser.close();
  }
}

export type Render = Awaited<ReturnType<typeof renderPage>>;
export async function reviewPage(
  job: Reader,
  proposal: Proposal,
  { wide, small, example, sidebar, checks }: Render,
  ask: Designer,
) {
  const verdict = await ask(
    judgment,
    "Compare the existing site reference (first image, top of a representative page), proposed desktop and mobile renders. Flag placeholder text, generic CTA labels or unfinished UI. Inspect the actual typography, spacing, legibility, navigation, branding, CTA, and whether the proposed text fits its component. Look for overlap, clipping, missing assets, inaccessible text, and unrelated styling. Verify every new claim against the original passage or the supplied reviewed article. For an update, only the short passage is meant to change. Verify that the new sentence gives visitors a concrete reason, decision or action relevant to the article. Reject edits that merely append filler or restate the original without helping the visitor. Do not demand a full article inside a short description. Report only concrete regressions or unsupported claims in problems. Return an empty array for a pass and summarize in one short sentence.",
    {
      design: proposal.design,
      sidebar: sidebar,
      path: proposal.path,
      change: proposal.summary,
      passage: job.brief.research?.details?.plan?.passage,
      copy: proposal.expected,
      article: job.draft.article,
    },
    [example, wide, small],
    1400,
  );
  if (verdict.problems.length)
    throw new PreviewError(
      "VISUAL_REVIEW",
      verdict.problems.join("\n").slice(0, 1000),
    );
  return { desktop: wide, mobile: small, checks: [...checks, verdict.summary] };
}
