import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { checkContents } from "../src/publication/contents";

test("the guide contents follow the reader on desktop, hide on mobile and reach every section", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      javaScriptEnabled: false,
      offline: true,
      viewport: { width: 1440, height: 1000 },
    });
    await page.setContent(`<style>
      main {display:grid; grid-template-columns: 1fr 20rem}
      article {height:2200px}
      aside {position:sticky;top:30px;align-self:start}
      @media(max-width:700px){aside{display:none}}
    </style>
    <main><article><h2 id="setup">Setup</h2><section id="examples"><h2>Examples</h2></section></article>
    <aside><a href="#setup">Setup</a><a href="#examples">Examples</a><a href="/product">See product</a></aside></main>`);
    expect(await checkContents(page, false)).toBe(true);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await checkContents(page, true)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    expect(await checkContents(page, true)).toBe(false);
    await page.evaluate(() => {
      document.querySelector("main")!.style.overflow = "hidden";
    });
    expect(await checkContents(page, false)).toBe(false);
    await page.evaluate(() => {
      document.querySelector("main")!.style.overflow = "visible";
    });
    await page
      .locator("h2")
      .first()
      .evaluate((el) => el.removeAttribute("id"));
    expect(await checkContents(page, false)).toBe(false);
  } finally {
    await browser.close();
  }
});
