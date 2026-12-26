import type { Page } from "playwright-core";
import type { ArticleExpectation } from "./verify";

export async function inspectPage(
  page: Page,
  path: string,
  expected: ArticleExpectation,
) {
  const article = path === expected.route;
  const listing = path === expected.listing;
  const home = path === expected.home;
  const base = new URL(expected.url).origin;
  const destinations = article
    ? [expected.listing, expected.home]
    : listing
      ? [expected.route]
      : home
        ? [expected.listing, expected.route]
        : [];
  const answers: string[] = [];
  if (article && expected.faq.length) {
    const disclosures = page.locator(
      "article summary, main summary, article button[aria-expanded], main button[aria-expanded]",
    );
    const buttons = await disclosures.all();
    for (const button of buttons.slice(0, 40).reverse()) {
      if (!(await button.isVisible())) continue;
      const label = await button
        .evaluate(
          (el) =>
            el.getAttribute("aria-expanded") === "true" ||
            el.closest("details[open]")
              ? ""
              : el.textContent?.trim(),
          undefined,
          { timeout: 750 },
        )
        .catch(() => "");
      if (
        !label ||
        !expected.faq.some(({ question }) => label.includes(question))
      )
        continue;
      if (
        !(await button.click({ timeout: 1000 }).then(
          () => true,
          () => false,
        ))
      )
        continue;
      const answer = await button
        .evaluate(
          (el) => {
            const id = el.getAttribute("aria-controls");
            const panel = id
              ? document.getElementById(id)
              : el.closest("details");
            return panel?.innerText.slice(0, 10000);
          },
          undefined,
          { timeout: 750 },
        )
        .catch(() => null);
      if (answer) answers.push(answer);
    }
  }
  const metrics = await page.evaluate(
    async ({ article, listing, base, forwarded }) => {
      const main = document.querySelector("main") ?? document.body;
      const visible = (el: Element) =>
        el.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }) && !!el.getClientRects().length;
      const headings = [...document.querySelectorAll("h1")].filter(visible);
      const font = (el: Element) =>
        getComputedStyle(el)
          .fontFamily.split(",")[0]!
          .replace(/["']/g, "")
          .trim();
      const bodyStyle = getComputedStyle(document.body);
      const prose = [...main.querySelectorAll("p")].find(
        (el) => visible(el) && el.innerText.length > 60,
      );
      const skin = {
        family: font(document.body),
        heading: font(headings[0] ?? document.body),
        paragraph: font(prose ?? main),
        background: bodyStyle.backgroundColor,
        color: bodyStyle.color,
        size: parseFloat(getComputedStyle(prose ?? main).fontSize),
      };
      const details = {
        path: location.pathname,
        listing: listing ? main.innerText.slice(0, 160000) : null,
        skin,
        title: document.title.slice(0, 400),
        heading:
          headings.length === 1 ? headings[0]?.innerText.slice(0, 500) : null,
        overflow: Math.max(
          0,
          document.documentElement.scrollWidth - innerWidth,
        ),
      };
      if (!article) return { ...details, post: null };
      const images = [...main.querySelectorAll("img")]
        .filter(visible)
        .slice(0, 60);
      images.forEach((image) => (image.loading = "eager"));
      await Promise.race([
        Promise.allSettled(images.map((i) => i.decode())),
        new Promise((resolve) => setTimeout(resolve, 3200)),
      ]);
      const controls = [...main.querySelectorAll("a[href]")].filter(
        (el): el is HTMLAnchorElement =>
          el instanceof HTMLAnchorElement && visible(el),
      );
      const urls = controls.slice(0, 400).map((a) => a.href.slice(0, 2500));
      const broken = [...main.querySelectorAll<HTMLAnchorElement>("a[href]")]
        .filter(
          (a) =>
            (a.origin === location.origin || a.origin === base) &&
            a.pathname === location.pathname &&
            a.hash &&
            (visible(a) || !!a.closest("details")),
        )
        .some((a) => {
          try {
            return !document.getElementById(
              decodeURIComponent(a.hash.slice(1)),
            );
          } catch {
            return true;
          }
        });
      const keep = (el: Element) => !el.closest("header,nav,footer");
      const own = new URL(base).hostname.replace(/^www\./, "");
      const local = [
        ...new Set(
          controls
            .filter(
              (a) =>
                keep(a) &&
                (a.origin === location.origin ||
                  (/^https?:$/.test(a.protocol) &&
                    a.hostname.replace(/^www\./, "") === own)) &&
                a.pathname !== location.pathname,
            )
            .map((a) => a.pathname),
        ),
      ];
      const paths = local.filter(
        (path) =>
          !forwarded.some(
            (prefix) => path === prefix || path.startsWith(prefix + "/"),
          ),
      );
      const failures: number[] = [];
      for (let i = 0; i < Math.min(24, paths.length); i += 6) {
        await Promise.all(
          paths.slice(i, i + 6).map(async (p, j) => {
            const url = new URL(location.origin);
            url.pathname = p;
            const response = await fetch(url, {
              method: "GET",
              signal: AbortSignal.timeout(3500),
            }).catch(() => null);
            await response?.body?.cancel();
            if (!response?.ok) failures.push(i + j);
          }),
        );
      }
      const structured = [
        ...document.querySelectorAll('script[type="application/ld+json"]'),
      ]
        .slice(0, 32)
        .map((el) => el.textContent?.slice(0, 100000) || "");
      const meta = (query: string) =>
        document.querySelector<HTMLMetaElement>(query)?.content?.slice(0, 600);
      const links = [
        ...document.querySelectorAll<HTMLLinkElement>("link[rel=canonical]"),
      ];
      const photos = images.filter(
        (el) => !el.closest("nav") && el.getBoundingClientRect().width > 48,
      );
      const drawings = [...main.querySelectorAll("svg")].filter(
        (el) =>
          !el.closest("nav") &&
          visible(el) &&
          el.getBoundingClientRect().width > 60,
      );
      return {
        ...details,
        post: {
          text: main.innerText.slice(0, 320000),
          urls,
          structured,
          broken,
          failed: failures.sort((a, b) => a - b),
          tested: Math.min(paths.length, 24),
          total: paths.length,
          forwarded: local.length - paths.length,
          description: meta("meta[name=description]"),
          canonical:
            links.length === 1
              ? links[0]!.getAttribute("href")?.slice(0, 1600)
              : null,
          robots: meta("meta[name=robots]"),
          og: meta('meta[property="og:title"]'),
          ogUrl: meta('meta[property="og:url"]'),
          images: photos.length + drawings.length,
          unloaded: images.filter((el) => !el.complete || el.naturalWidth === 0)
            .length,
          alt: photos.filter((el) => !el.hasAttribute("alt")).length,
        },
      };
    },
    { article, listing, base, forwarded: expected.forwarded ?? [] },
  );
  if (metrics.post && answers.length)
    metrics.post.text += "\n" + answers.join("\n");
  async function navigate() {
    if (!destinations.length) return true;
    const anchors = page.locator("a[href]");
    async function find() {
      return anchors.evaluateAll(
        (links, { destinations, base }) => {
          for (const path of destinations) {
            const index = links.findIndex(
              (a) =>
                a instanceof HTMLAnchorElement &&
                [location.origin, base].includes(a.origin) &&
                a.pathname.replace(/\/$/, "") === path.replace(/\/$/, "") &&
                a.checkVisibility({
                  opacityProperty: true,
                  visibilityProperty: true,
                }) &&
                !!a.getClientRects().length,
            );
            if (index >= 0) return { index, path };
          }
        },
        { destinations, base },
      );
    }
    let target = await find();
    if (!target) {
      const menus = page.locator(
        "header button[aria-expanded=false],nav button[aria-expanded=false],header button[aria-controls],header button[aria-label],nav summary",
      );
      for (const button of (await menus.all()).slice(0, 4)) {
        if (!(await button.isVisible())) continue;
        await button.click({ timeout: 700 }).catch(() => {});
        target = await find();
        if (target) break;
      }
    }
    if (!target) return false;
    const link = anchors.nth(target.index);
    const separate =
      (await link.getAttribute("target", { timeout: 700 })) === "_blank";
    const next = separate
      ? page.waitForEvent("popup", { timeout: 3000 }).catch(() => null)
      : Promise.resolve(page);
    if (
      !(await link.click({ timeout: 2500 }).then(
        () => true,
        () => false,
      ))
    )
      return false;
    const opened = await next;
    if (!opened) return false;
    await opened.waitForURL(
      (url) =>
        url.origin === new URL(page.url()).origin &&
        url.pathname.replace(/\/$/, "") === target.path.replace(/\/$/, ""),
      { timeout: 3000, waitUntil: "domcontentloaded" },
    );
    return true;
  }
  return { ...metrics, linked: await navigate().catch(() => false) };
}

export type Observation = Awaited<ReturnType<typeof inspectPage>>;
