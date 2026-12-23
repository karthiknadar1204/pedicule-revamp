import assert from "node:assert/strict";
import test from "node:test";
import { allowedResource, publicAddress } from "./render";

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
