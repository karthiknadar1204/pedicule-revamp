import { expect, test } from "bun:test";
import {
  chooseSearchProperty,
  hasSearchSetupAccess,
  searchSetupScopes,
  setupProperty,
  sitemapHealth,
} from "@repo/contracts";
import { beginGoogle } from "./oauth";
import { searchProperties } from "./properties";
import { siteSitemap, sitemapReading, verificationBody } from "./search-setup";

const site = "https://photos.example.org/";
const domain = "sc-domain:photos.example.org";

test("Search Console setup requires both granted permissions and preserves Analytics read-only access", async () => {
  const config = {
    clientId: "test.apps.googleusercontent.com",
    clientSecret: crypto.randomUUID(),
    redirectUri: "http://localhost/callback",
  };
  const { url } = await beginGoogle(
    config,
    ["analytics", "search"],
    crypto.randomUUID(),
    true,
  );
  const requested = new URL(url).searchParams.get("scope")!.split(" ");
  expect(requested).toEqual([
    "openid",
    "email",
    "https://www.googleapis.com/auth/analytics.readonly",
    ...searchSetupScopes,
  ]);
  expect(hasSearchSetupAccess(requested)).toBeTrue();
  expect(hasSearchSetupAccess([searchSetupScopes[0]])).toBeFalse();
  expect(hasSearchSetupAccess([searchSetupScopes[1]])).toBeFalse();
  await expect(
    beginGoogle(config, ["analytics"], crypto.randomUUID(), true),
  ).rejects.toMatchObject({ kind: "invalid" });
});

test("verified matching properties win in domain and exact URL order while an accessible selection is preserved", () => {
  const first = "https://www.photos.example.org/";
  const sites = searchProperties([
    {
      siteUrl: "sc-domain:irrelevant.example.org",
      permissionLevel: "siteOwner",
    },
    { siteUrl: domain, permissionLevel: "siteUnverifiedUser" },
    { siteUrl: first, permissionLevel: "siteRestrictedUser" },
    { siteUrl: site, permissionLevel: "siteFullUser" },
  ]);
  const parent = "sc-domain:example.org";
  const explicit = searchProperties([
    { siteUrl: parent, permissionLevel: "siteOwner" },
  ]);
  expect(chooseSearchProperty(site, explicit, null)).toBeNull();
  expect(chooseSearchProperty(site, explicit, parent)?.id).toBe(parent);
  expect(chooseSearchProperty(site + "docs/", explicit, parent)).toBeNull();
  expect(chooseSearchProperty(site, sites, domain)?.id).toBe(site);
  expect(chooseSearchProperty(site, sites, first)?.id).toBe(first);
  const verified = searchProperties([
    { siteUrl: domain, permissionLevel: "siteOwner" },
  ]);
  expect(chooseSearchProperty(site, [...sites, ...verified], null)?.id).toBe(
    domain,
  );
  expect(chooseSearchProperty(site, sites.slice(0, 1), null)).toBeNull();
  expect(
    chooseSearchProperty("https://secure.photos.example.org", verified, null),
  ).toBeNull();
});

test("two sites sharing a host can only link their own folder, even if a root property was previously selected", () => {
  const folder = site + "photos/";
  const sites = searchProperties(
    [domain, site, folder, site + "printing/"].map((siteUrl) => ({
      siteUrl,
      permissionLevel: "siteOwner",
    })),
  );
  expect(chooseSearchProperty(folder, sites, domain)?.id).toBe(folder);
  expect(chooseSearchProperty(site + "printing", sites, folder)?.id).toBe(
    site + "printing/",
  );
  expect(chooseSearchProperty(site + "photo", sites, null)).toBeNull();
  expect(sites.map((property) => setupProperty(folder, property))).toEqual([
    false,
    false,
    true,
    false,
  ]);
});

test("verification allows only Google HTML file names", () => {
  expect(verificationBody("googleac43.html")).toBe(
    "google-site-verification: googleac43.html",
  );
  for (const invalid of [
    "../googleac43.html",
    "googlea/b.html",
    "google.html",
    "google123.js",
    "google123.html?x=1",
  ])
    expect(() => verificationBody(invalid)).toThrow();
});

test("robots can select a same-site HTTPS sitemap but never another tenant’s folder", () => {
  const robots = [
    "Sitemap: https://photos.example.org.invalid/s.xml",
    "Sitemap: http://photos.example.org/s.xml",
    "Sitemap: https://admin@photos.example.org/s.xml",
    "Sitemap: https://photos.example.org:1234/s.xml",
    "sitemap: https://www.photos.example.org/index.xml",
    "Sitemap: https://photos.example.org/other.xml",
  ].join("\n");
  expect(siteSitemap(site, robots)).toBe(
    "https://www.photos.example.org/index.xml",
  );
  expect(siteSitemap(site + "shop", robots)).toBe(site + "shop/sitemap.xml");
  expect(siteSitemap(site, "")).toBe(site + "sitemap.xml");
});

test("an exact sitemap read 14 days ago is stale even with fresher alternatives; an absent sitemap uses only same-site reads", () => {
  const now = new Date("2026-11-15T00:00:00Z");
  const map = site + "sitemap.xml";
  const other = {
    path: site + "blog/s.xml",
    lastDownloaded: "2026-11-14T12:00:00Z",
  };
  const exact = {
    path: "http://www.photos.example.org/sitemap.xml/",
    lastDownloaded: "2026-11-01T00:00:00Z",
  };
  expect(sitemapReading(site, map, [other, exact], now)).toMatchObject({
    stale: true,
    lastReadAt: "2026-11-01T00:00:00.000Z",
  });
  expect(sitemapReading(site, map, [other], now).stale).toBeFalse();
  expect(
    sitemapReading(site + "shop", site + "shop/sitemap.xml", [other], now),
  ).toMatchObject({ stale: true, lastReadAt: null });
  expect(
    sitemapReading(site, map, [{ ...exact, lastDownloaded: null }, other], now)
      .stale,
  ).toBeTrue();
  expect(
    sitemapReading(
      site,
      map,
      [{ ...exact, lastDownloaded: "2026-11-01T00:00:01Z" }],
      now,
    ).stale,
  ).toBeFalse();
});

test("sitemap submission persists across serialization until Google reads the file", () => {
  const now = new Date("2026-11-15T01:00:00Z");
  const map = site + "sitemap.xml";
  const submitted = {
    path: map,
    lastSubmitted: "2026-11-15T00:00:00.000Z",
    lastDownloaded: "2026-10-20T12:00:00.000Z",
    isPending: true,
    warnings: "3",
    errors: "0",
  };
  const reading = sitemapReading(site, map, [submitted], now);
  const cached = JSON.stringify({ ...reading, canSubmit: true });
  expect(sitemapHealth.parse(JSON.parse(cached))).toMatchObject({
    pending: true,
    stale: true,
    submittedAt: submitted.lastSubmitted,
    lastReadAt: submitted.lastDownloaded,
    errors: 0,
    warnings: 3,
  });
  const read = {
    ...submitted,
    errors: "2",
    isPending: false,
    lastDownloaded: now.toISOString(),
  };
  expect(sitemapReading(site, map, [read], now)).toMatchObject({
    pending: false,
    stale: false,
    lastReadAt: read.lastDownloaded,
    errors: 2,
    warnings: 3,
  });
});

test("a failed Google fetch remains actionable even when Google marks it pending", () => {
  const map = site + "sitemap.xml";
  const failed = {
    path: map,
    lastSubmitted: "2026-12-26T10:35:07.610Z",
    isPending: true,
    errors: "1",
    warnings: "0",
  };
  const checked = new Date("2026-12-26T10:37:28.985Z");
  expect(sitemapReading(site, map, [failed], checked)).toMatchObject({
    pending: false,
    stale: true,
    lastReadAt: null,
    errors: 1,
  });
});

test("only recent submissions for this sitemap block retries", () => {
  const now = new Date("2026-11-15T01:00:00Z");
  const map = site + "sitemap.xml";
  const entry = {
    path: map,
    lastSubmitted: "2026-11-15T00:00:00Z",
  };
  expect(sitemapReading(site, map, [entry], now)).toMatchObject({
    pending: true,
    lastReadAt: null,
  });
  const old = {
    ...entry,
    isPending: true,
    lastSubmitted: "2026-10-20T00:00:00Z",
  };
  expect(sitemapReading(site, map, [old], now).pending).toBeFalse();
  const other = {
    ...entry,
    path: site + "other.xml",
    errors: "7",
    isPending: true,
  };
  expect(sitemapReading(site, map, [other], now)).toMatchObject({
    stale: true,
    pending: false,
    submittedAt: null,
    errors: 0,
  });
});
