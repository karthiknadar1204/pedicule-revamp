import { expect, test } from "bun:test";
import { setupRepository } from "@repo/contracts";
import { websiteHome } from "worker/website";
import { serveSite, html, missing } from "../../worker/tests/crawl-fixture";
import {
  alternatives,
  chooseRepository,
  homepageAssets,
  repositoryEvidence,
} from "../src/setup-github-recovery";

test("the final homepage host and site folder bound eligible static file names", async () => {
  const site = await serveSite((url) => {
    if (url.pathname === "/robots.txt") return missing();
    if (url.hostname === "art.example")
      return Response.redirect("https://www.art.example/press/");
    return html(`
      <img src="/_next/image?url=%2Fpress%2Fportraits%2Fink.webp&amp;w=400">
      <img src="/_vercel/image?w=200&amp;url=%2Fpress%2Fteam.jpg">
      <img srcset="./portraits/ink.webp 1x, ./portraits/ink2.webp 2x">
      <meta content="https://www.art.example/press/front%20cover.png">
      <link href="./type/title.woff2?v=2">
      <a href="/press/rates.pdf#page=2">Prices</a>
      <img src="/press/favicon.svg">
      <img src="/press/og.png">
      <img src="/press/logo.png">
      <img src="/press/assets/hero.png">
      <img src="/press/_next/image.png">
      <img src="/press/hero.2a50ed46.png">
      <img src="/press/hero_hu21ffee86_resize.jpg">
      <img src="/press/api/media/files/photo.png">
      <img src="/press/static/62dc1ffd900fe83c/thumb.jpg">
      <img src="/press/%f.png">
      <img src="/cover.png">
      <img src="/pressure/node.jpg">
      <img src="https://cdn.example/press/cover.png">
      <img src="/_next/image?url=https%3A%2F%2Fcdn.example%2Fpress%2Falternate.png">
      ${" ".repeat(400000)}<img src="/press/beyond.png">
    `);
  });
  try {
    const home = await websiteHome("https://art.example/press", site.network);
    expect(home.url).toBe("https://www.art.example/press/");
    const assets = homepageAssets(home);
    expect(assets).toEqual([
      "portraits/ink.webp",
      "team.jpg",
      "front cover.png",
      "type/title.woff2",
      "rates.pdf",
    ]);
    const files = [
      "public/portraits/ink.webp",
      "public/notteam.jpg",
      "type/title.woff2",
      "app/static/rates.pdf",
      "other/type/title.woff2",
    ];
    expect(
      repositoryEvidence(assets, { paths: files, truncated: false }),
    ).toEqual({ named: 5, found: 3, verdict: "match", empty: false });
  } finally {
    await site.close();
  }
});

test("blocked origins and robots exclusions cannot supply replacement evidence", async () => {
  const site = await serveSite((url) => {
    if (url.pathname === "/robots.txt")
      return new Response("User-agent: *\nDisallow: /drafts");
    return Response.redirect("https://other.example/");
  });
  try {
    await expect(
      websiteHome("https://art.example/drafts", site.network),
    ).rejects.toThrow("robots_denied");
    await expect(
      websiteHome("https://art.example/", site.network),
    ).rejects.toThrow("external_redirect");
    expect(site.requests).toEqual([
      "https://art.example/robots.txt",
      "https://art.example/robots.txt",
      "https://art.example/",
    ]);
  } finally {
    await site.close();
  }
});

test("a complete empty tree is conclusive, sparse and truncated results stay inconclusive", () => {
  const images = Array.from({ length: 20 }, (_, i) => `photos/image${i}.webp`);
  const judge = (named: number, found: number, truncated: boolean) =>
    repositoryEvidence(images.slice(0, named), {
      paths: ["README.md", ...images.slice(0, found)],
      truncated,
    }).verdict;
  expect(judge(2, 2, false)).toBe("unknown");
  expect(judge(3, 0, false)).toBe("mismatch");
  expect(judge(20, 2, false)).toBe("mismatch");
  expect(judge(20, 3, false)).toBe("unknown");
  expect(judge(20, 9, false)).toBe("unknown");
  expect(judge(20, 10, false)).toBe("match");
  expect(judge(20, 10, true)).toBe("match");
  expect(judge(20, 0, true)).toBe("unknown");
  expect(repositoryEvidence([], { paths: [], truncated: false })).toMatchObject(
    { verdict: "mismatch", empty: true },
  );
  expect(
    repositoryEvidence(images, { paths: [], truncated: true }),
  ).toMatchObject({ verdict: "unknown", empty: false });
});

function repo(repositoryId: number, installationId: number) {
  return setupRepository.parse({
    repositoryId,
    installationId,
    fullName: "workshop/site-" + repositoryId,
    branch: "trunk",
    sha: repositoryId.toString(16).padStart(40, "0"),
    ownerId: "owner",
    login: "installer",
    githubUserId: 34,
    canPublish: true,
  });
}

test("search excludes the current, already-bound, duplicate and other installation repositories before the cap", () => {
  const current = repo(4, 2);
  const choices = [
    repo(5, 1),
    repo(4, 2),
    repo(6, 2),
    repo(6, 2),
    ...Array.from({ length: 16 }, (_, i) => repo(i + 7, 2)),
  ];
  const eligible = alternatives(current, [7], choices);
  expect(eligible).toHaveLength(15);
  expect(eligible[0]?.repositoryId).toBe(6);
  expect(eligible[1]?.repositoryId).toBe(8);
  expect(eligible.at(-1)?.repositoryId).toBe(21);
});

test("wrong repository recovery switches only with one conclusive match and keeps ambiguity explicit", () => {
  const assets = homepageAssets({
    url: "https://university.example/",
    html: '<img src="/gate.jpg"><img src="/map.svg"><img src="/events.jpg">',
  });
  const miss = repositoryEvidence(assets, {
    paths: ["README.md"],
    truncated: false,
  });
  const partial = repositoryEvidence(assets, {
    paths: ["www/map.svg"],
    truncated: false,
  });
  const match = repositoryEvidence(assets, {
    paths: ["public/gate.jpg", "public/map.svg"],
    truncated: false,
  });
  const a = { repository: repo(21, 2), evidence: match };
  const b = { repository: repo(22, 2), evidence: partial };
  expect(chooseRepository(miss, [b])).toMatchObject({
    verdict: "mismatch",
    matches: [],
    replacement: null,
  });
  expect(chooseRepository(partial, [a])).toMatchObject({
    verdict: "unknown",
    replacement: null,
  });
  expect(chooseRepository(miss, [a, b])).toMatchObject({
    verdict: "match",
    replacement: a.repository,
    found: 2,
  });
  const ambiguous = chooseRepository(miss, [a, { ...b, evidence: match }]);
  expect(ambiguous).toMatchObject({ verdict: "mismatch", replacement: null });
  expect(ambiguous.matches).toEqual([
    { installationId: 2, repositoryId: 21, fullName: a.repository.fullName },
    { installationId: 2, repositoryId: 22, fullName: b.repository.fullName },
  ]);
});
