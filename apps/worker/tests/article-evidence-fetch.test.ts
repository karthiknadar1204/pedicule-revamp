import { expect, test } from "bun:test";
import {
  onwardLink,
  parseEvidencePage,
  readEvidencePage,
} from "../src/article-evidence-fetch";

const source = "https://school.example.org/course";
test("Read only public HTTP destinations, even for forwarded addresses", async () => {
  for (const url of [
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://10.0.0.1/",
    "http://app.local/",
  ]) {
    expect(await readEvidencePage(url, "en")).toMatchObject({
      ok: false,
      unread: { url, reason: "private" },
    });
  }
  for (const url of [
    "file:///tmp/page",
    "https://name:pass@example.com",
    "http://example.com:8080/",
  ]) {
    expect(await readEvidencePage(url, "en")).toMatchObject({
      ok: false,
      unread: { url, reason: "invalid-url" },
    });
  }
});
test("A redirect notice supplies an external page or remains unresolved", () => {
  expect(
    onwardLink('<a href="https://google.co.uk/">Exit</a><p>Checking</p>'),
  ).toBeNull();
  expect(
    onwardLink(
      '<meta content="1; URL=' +
        source +
        '?a=1&amp;b=2" http-equiv="Refresh"><a href="https://elsewhere.org/">Exit</a>',
    ),
  ).toBe(source + "?a=1&b=2");
  expect(
    onwardLink(
      '<a href="javascript:void(0)">Exit</a><a href="' +
        source +
        '">Continue</a>',
    ),
  ).toBe(source);
});
test("A long dated page keeps its body, table, outline and full length while bounding evidence text", () => {
  const html =
    '<title>Study &amp; learn</title><script type="application/ld+json">{"datePublished":"2026-01-01"}</script><main><header>Offer</header><h1>Morning classes</h1><nav>Skip</nav><table><tr><td>Basic</td><td>$29/mo</td></tr></table><ul><li>Reserve online</li></ul><p>' +
    "lesson ".repeat(3500) +
    "</p><h2>Questions</h2></main>";
  const read = parseEvidencePage(source, html, "en");
  if (!read.ok) throw new Error(read.unread.why);
  expect(read.page).toMatchObject({
    publishedAt: "2026-01-01T00:00:00.000Z",
    title: "Study & learn",
    headings: ["Morning classes", "Questions"],
  });
  expect(read.page.wordCount).toBeGreaterThan(3500);
  expect(read.page.text.length).toBe(16000);
  expect(
    read.page.text.startsWith(
      "## Morning classes\nBasic | $29/mo\n- Reserve online\n",
    ),
  ).toBe(true);
});
test("Reject short shells after boilerplate is removed and prefer the article date", () => {
  const body =
    '<meta property="article:published_time" content="2025-01-01"><script>{"datePublished":"2026-01-01"}</script><aside>' +
    "x".repeat(500) +
    "</aside><p>" +
    "y".repeat(299);
  expect(parseEvidencePage(source, body, "en")).toMatchObject({
    ok: false,
    unread: { reason: "too-short" },
  });
  expect(parseEvidencePage(source, body + "z", "en")).toMatchObject({
    ok: true,
    page: { publishedAt: "2025-01-01T00:00:00.000Z" },
  });
});
