import { load } from "cheerio";
import type { EvidenceRead, EvidenceUnread } from "@repo/contracts";
import { guardedFetch, SiteError, websiteUrl } from "./website/network";

const google = /(?:^|\.)google\.[a-z.]+$/i;
const clean = (s: string) => s.replace(/\s+/gu, " ").trim();
const unread = (
  url: string,
  reason: EvidenceUnread["reason"],
  why: string,
): EvidenceRead => ({ ok: false, unread: { url, reason, why } });

export function onwardLink(html: string) {
  const $ = load(html);
  const refresh = $('meta[http-equiv="refresh" i]')
    .attr("content")
    ?.match(/url\s*=\s*['"]?([^'"\s>]+)/i)?.[1];
  const links = $("a[href]")
    .toArray()
    .map((el) => $(el).attr("href"));
  for (const link of [refresh, ...links]) {
    const target = link && URL.parse(link);
    if (
      target &&
      /^(https?):$/.test(target.protocol) &&
      !google.test(target.hostname)
    )
      return target.href;
  }
  return null;
}

export function parseEvidencePage(
  url: string,
  html: string,
  language: string,
): EvidenceRead {
  const $ = load(html);
  const date =
    $('meta[property="article:published_time"]').attr("content") ??
    html.slice(0, 60_000).match(/"datePublished"\s*:\s*"([^"]{1,100})"/)?.[1];
  const millis = date ? Date.parse(date) : NaN;
  const title = clean($("title").first().text()).slice(0, 300) || null;
  $(
    "nav,aside,footer,header,form,template,style,script,noscript,svg,[hidden]",
  ).remove();
  const root =
    [$("main").first(), $("article").first()].find(
      (el) => el.text().trim().length >= 300,
    ) ?? $("body");
  root.find("tr").each((_, row) => {
    const cells = $(row)
      .children("td,th")
      .toArray()
      .map((el) => clean($(el).text()));
    if (cells.length) $(row).text(cells.join(" | "));
  });
  root.find("h1,h2,h3,h4,h5,h6").prepend("\n## ");
  root.find("li").prepend("\n- ");
  root.find("br").replaceWith("\n");
  root
    .find(
      "li,p,div,tr,table,section,h1,h2,h3,h4,h5,h6,ul,ol,pre,blockquote,article",
    )
    .append("\n");
  const lines = root
    .text()
    .slice(0, 250_000)
    .split("\n")
    .map(clean)
    .filter(Boolean);
  const text = lines.join("\n");
  if (text.length < 300)
    return unread(url, "too-short", "Less than 300 readable characters.");
  const lang = language.split(/[-_]/)[0]!.toLowerCase();
  const wordCount = ["zh", "ja", "my", "th", "km", "lo"].includes(lang)
    ? [
        ...new Intl.Segmenter(lang, { granularity: "word" }).segment(text),
      ].filter((w) => w.isWordLike).length
    : (text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0);
  return {
    ok: true,
    page: {
      url,
      title,
      publishedAt: Number.isFinite(millis)
        ? new Date(millis).toISOString()
        : null,
      text: text.slice(0, 16_000),
      headings: lines
        .filter((line) => line.startsWith("## "))
        .slice(0, 40)
        .map((line) => line.slice(3)),
      wordCount,
    },
  };
}

async function cappedHtml(response: Response, limit: number) {
  const chunks: Uint8Array[] = [];
  if (!response.body) return "";
  let remaining = limit;
  for await (const data of response.body) {
    chunks.push(data.subarray(0, remaining));
    remaining -= data.byteLength;
    if (remaining <= 0) break;
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readEvidencePage(
  url: string,
  language: string,
): Promise<EvidenceRead> {
  let target = url;
  for (let hop = 0; hop <= 5; hop++) {
    const signal = AbortSignal.timeout(8000);
    let response: Response | undefined;
    try {
      const current = websiteUrl(target);
      response = await guardedFetch(current, signal);
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location)
          return unread(
            url,
            "redirect",
            "Redirect did not supply a destination.",
          );
        target = websiteUrl(location, current).href;
        continue;
      }
      if (!response.ok)
        return unread(url, "blocked-status", "HTTP " + response.status);
      const type = response.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase();
      if (!type || !["text/html", "application/xhtml+xml"].includes(type))
        return unread(url, "not-html", "Expected an HTML page.");
      if (
        google.test(current.hostname) &&
        /^\/(?:goto|url)(?:\/|$)/.test(current.pathname)
      ) {
        const next = onwardLink(await cappedHtml(response, 65_536));
        if (!next)
          return unread(
            url,
            "redirect",
            "Google redirector has no destination yet.",
          );
        target = next;
        continue;
      }
      return parseEvidencePage(
        current.href,
        await cappedHtml(response, 1_500_000),
        language,
      );
    } catch (error) {
      if (signal.aborted)
        return unread(url, "timeout", "Timed out reading this page.");
      if (error instanceof SiteError) {
        if (error.message === "private_destination")
          return unread(url, "private", "Destination is not public.");
        if (error.message === "invalid_url")
          return unread(
            url,
            hop || response ? "redirect" : "invalid-url",
            "Invalid page address.",
          );
      }
      return unread(url, "network", "Unable to retrieve this page.");
    } finally {
      if (response && !response.bodyUsed)
        await response.body?.cancel().catch(() => {});
    }
  }
  return unread(url, "redirect", "Exceeded five redirects.");
}
