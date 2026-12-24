import assert from "node:assert/strict";
import test from "node:test";
import { allowedResource, publicAddress, publicCover } from "./render";

test("preview accepts public internet addresses and rejects internal networks and mapped addresses", () => {
  assert.ok(publicAddress("93.184.216.34"));
  assert.ok(publicAddress("2606:4700:4700::1111"));
  for (const ip of [
    "127.0.0.1",
    "169.254.169.254",
    "192.168.0.1",
    "10.0.0.5",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::a",
  ]) {
    assert.equal(publicAddress(ip), false);
  }
});

test("a page preview only loads one document and scoped assets without executing application code", () => {
  const site = "https://example.org/catalog/";
  const page = new URL("page", site);
  const allow = (path: string, kind: string) =>
    allowedResource(page, new URL(path, site).href, kind, site, [
      "/catalog/private*",
    ]);
  assert.ok(allow("page", "document"));
  assert.ok(allow("images/example.jpg", "image"));
  assert.ok(allow("page.css", "stylesheet"));
  assert.ok(allow("font.woff", "font"));
  for (const url of [
    "https://assets.example.org/catalog/i.svg",
    "https://user:password@example.org/catalog/x",
    "/other/image",
    "/catalog/%70rivate/file",
    "/catalog/api/status",
    "/catalog/%252e%252e/icon",
  ]) {
    assert.equal(allow(url, "image"), false);
  }
  assert.equal(allow("another", "document"), false);
  assert.equal(allow("widget.js", "script"), false);
  assert.equal(allow("live", "fetch"), false);
});

test("external previews can only retrieve an exact declared HTTPS cover also shown in the article", () => {
  const page = new URL("https://website.example/blog/guide");
  const url = "https://images.example/cover/diagram";
  assert.equal(publicCover(page, url, [url])?.href, url);
  assert.equal(publicCover(page, url, [url + "-other"]), null);
  for (const image of [
    "http://images.example/cover",
    "https://127.0.0.1/photo",
    "https://website.example/private",
    "https://www.website.example/login",
    "https://user:secret@images.example/cover",
    "https://images.example:8000/cover",
    url + "?key=secret",
    url + "#fragment",
    url + "%2fprivate",
  ])
    assert.equal(publicCover(page, image, [image]), null);
});
