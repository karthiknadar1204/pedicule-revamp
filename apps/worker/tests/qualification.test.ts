import { expect, test } from "bun:test";
import { createSocket } from "node:dgram";
import { Resolver } from "node:dns/promises";
import { once } from "node:events";
import { decode, encode, AUTHORITATIVE_ANSWER } from "dns-packet";
import { qualification } from "@repo/contracts";
import { network } from "../src/website/network";
import { qualifyWebsite } from "../src/website/qualification";
import { ageEvidence } from "../src/website/website-age";
import { html, missing, serveSite } from "./crawl-fixture";

test("qualification follows the www alias, keeps the folder and inspects only its own blog", async () => {
  const server = await serveSite((url) => {
    if (url.pathname === "/robots.txt") return missing();
    if (url.hostname === "art.example")
      return Response.redirect("https://www.art.example/course/");
    if (url.pathname === "/course/blog")
      return html("<article>Painting techniques</article>");
    if (url.pathname.startsWith("/course")) {
      const response = html(
        `<html lang="fr-CA"><title>Classes</title><meta property="og:site_name" content="Atelier"><script src="/_next/static/app.js"></script><img src="https://cdn.shopify.com/sample.jpg"></html>`,
      );
      response.headers.set("x-vercel-id", "edge");
      return response;
    }
    return missing();
  });
  try {
    const checked = qualification.parse(
      await qualifyWebsite(
        "art.example/course/?token=abc#section",
        server.network,
      ),
    );
    expect(checked).toMatchObject({
      url: "https://art.example/course/",
      company: "Atelier",
      language: "fr",
      country: "CA",
      host: "Vercel",
      framework: "Next.js",
      platform: "nextjs",
      hasBlog: true,
      confidence: "medium",
      verdict: "ready",
      canContinue: true,
    });
    expect(server.requests).toContain("https://www.art.example/course/blog");
    expect(
      server.requests.every(
        (x) => !x.includes("token") && !x.endsWith("example/blog"),
      ),
    ).toBe(true);
  } finally {
    await server.close();
  }
});

test("a missing site, a folder project, an upstream outage, a private address and a moved website have distinct outcomes", async () => {
  const server = await serveSite(({ pathname }) => {
    if (pathname === "/down") return new Response(null, { status: 503 });
    if (pathname === "/private") return Response.redirect("https://127.0.0.1");
    if (pathname === "/old")
      return Response.redirect(
        "https://othersite.example/books/?ticket=secret",
      );
    return missing();
  });
  try {
    for (const [site, verdict] of [
      ["await.example/missing", "missing"],
      ["author.github.io", "folder"],
      ["author.github.io/missing", "missing"],
      ["await.example/down", "unknown"],
      ["await.example/private", "blocked"],
      ["lab.internal", "blocked"],
      ["await.example/old", "moved"],
    ] as const) {
      const result = qualification.parse(
        await qualifyWebsite(site, server.network),
      );
      expect(result.verdict).toBe(verdict);
      expect(result.destination).toBe(
        verdict === "moved" ? "https://othersite.example/books/" : null,
      );
      expect(result.canContinue).toBe(false);
    }
    expect(
      server.requests.every((x) => !/othersite|127\.0|internal/.test(x)),
    ).toBe(true);
  } finally {
    await server.close();
  }
});

test("authoritative DNS absence differs from a temporary resolver failure", async () => {
  const dns = new Resolver({ timeout: 400, tries: 1 });
  const authority = createSocket("udp4");
  authority.on("message", (packet, client) => {
    const { questions, id } = decode(packet);
    const status = questions?.[0]?.name?.endsWith("absent.example") ? 3 : 2;
    authority.send(
      encode({
        id,
        type: "response",
        questions,
        answers: [],
        flags: AUTHORITATIVE_ANSWER | status,
      }),
      client.port,
      client.address,
    );
  });
  authority.bind(0, "127.0.0.1");
  await once(authority, "listening");
  dns.setServers(["127.0.0.1:" + authority.address().port]);
  try {
    expect(
      (await qualifyWebsite("absent.example", { ...network, dns })).verdict,
    ).toBe("missing");
    expect(
      (await qualifyWebsite("retry.example", { ...network, dns })).verdict,
    ).toBe("unknown");
  } finally {
    authority.close();
  }
});

test("builder evidence respects separate weak signals, hosted code and explicit vendor metadata", async () => {
  const server = await serveSite(({ pathname }) => {
    if (pathname === "/robots.txt" || pathname.endsWith("/blog"))
      return missing();
    if (pathname === "/framer")
      return html('<meta name="generator" content="Framer">');
    if (pathname === "/export")
      return html(
        '<meta name="generator" content="Astro"><img src="/wp-content/image.jpg">',
      );
    if (pathname === "/builder")
      return html(
        '<img src="/wp-content/image.jpg"><script src="/wp-includes/theme.js"></script>',
      );
    if (pathname === "/store") {
      const page = html('<script src="/_next/static/store.js"></script>');
      page.headers.set("x-shopid", "spa");
      return page;
    }
    return html("<h1>Independent publisher</h1>");
  });
  try {
    for (const [path, platform, verdict] of [
      ["framer", "framer", "unsupported"],
      ["export", "static", "ready"],
      ["builder", "wordpress", "blocked"],
      ["store", "shopify", "unsupported"],
      ["plain", "static", "unknown"],
    ] as const) {
      expect(
        await qualifyWebsite("workshop.example/" + path, server.network),
      ).toMatchObject({ platform, verdict });
    }
  } finally {
    await server.close();
  }
});

test("registration and public launch evidence remain independent and invalid dates are ignored", async () => {
  const server = await serveSite(({ hostname, pathname, searchParams }) => {
    if (hostname === "rdap.org" && pathname === "/domain/studio.example")
      return Response.redirect("https://registry.example/site");
    if (hostname === "registry.example")
      return Response.json({
        ldhName: "studio.example",
        events: [
          { eventAction: "registration", eventDate: "2018-02-24T12:36:14Z" },
        ],
      });
    if (hostname === "web.archive.org") {
      return new Response(
        searchParams.get("url") === "www.studio.example/learn"
          ? "20210415143620"
          : "20230231143620",
      );
    }
    return missing();
  });
  try {
    expect(
      await ageEvidence(server.network, "https://www.studio.example/learn/"),
    ).toEqual({ registeredAt: "2018-02-24", archivedAt: "2021-04-15" });
    expect(await ageEvidence(server.network, "https://new.example/")).toEqual({
      registeredAt: null,
      archivedAt: null,
    });
  } finally {
    await server.close();
  }
});
