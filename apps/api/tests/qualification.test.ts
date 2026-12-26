import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { generateSignedCookie } from "hono/cookie";
import { qualification } from "@repo/contracts";
import { qualificationRoutes } from "../src/qualification-routes";

const secret = randomUUID();
const origin = "https://web.example";
const path = "/api/v1/qualification";
const app = new Hono().route(path, qualificationRoutes(secret, origin));
const headers = { origin, "Content-Type": "application/json" };

test("only same-origin submissions set a signed pending address, and a blocked destination cannot be confirmed", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  try {
    const target = new URL(path, server.url);
    const body = JSON.stringify({
      url: "https://internal.example.internal/test?auth=foo#key",
      confirmGithub: true,
    });
    const rejected = await fetch(target, {
      method: "POST",
      headers: { ...headers, origin: "https://other.example" },
      body,
    });
    expect(rejected.status).toBe(403);
    expect(rejected.headers.has("set-cookie")).toBe(false);
    const response = await fetch(target, { method: "POST", body, headers });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const checked = await response.json();
    expect(checked).toMatchObject({
      qualification: {
        url: "https://internal.example.internal/test",
        verdict: "blocked",
        confirmed: false,
        canContinue: false,
      },
    });
    const set = response.headers.get("set-cookie")!;
    expect(set).toContain("HttpOnly");
    expect(set).toContain("Secure");
    expect(set).toContain("SameSite=Lax");
    expect(set).toContain("Max-Age=86400");
    const cookie = set.split(";")[0]!;
    const resume = await fetch(target, { headers: { cookie } });
    expect(await resume.json()).toEqual(checked);
    const forget = await fetch(target, {
      method: "DELETE",
      headers: { origin, cookie },
    });
    expect(forget.status).toBe(204);
    expect(forget.headers.get("set-cookie")).toContain("Max-Age=0");
  } finally {
    await server.stop(true);
  }
});

async function resumeCookie(date: Date, key: string) {
  const site = qualification.parse({
    url: "https://studio.example/learn",
    checkedAt: date.toISOString(),
    verdict: "unknown",
    destination: null,
    platform: "static",
    host: null,
    framework: null,
    signals: ["Unconfirmed"],
    confidence: "low",
    hasBlog: false,
    company: "École d’art",
    language: "fr",
    country: "CA",
    canContinue: false,
    confirmed: false,
  });
  const value = Buffer.from(JSON.stringify(site)).toString("base64url");
  return (
    await generateSignedCookie("pedicule_setup", value, "setup:" + key)
  ).split(";")[0]!;
}

test("an interrupted setup survives another tab, but stale, future and forged evidence are rejected", async () => {
  const now = new Date();
  const cookie = await resumeCookie(now, secret);
  const valid = await app.request(path, { headers: { cookie } });
  expect(await valid.json()).toMatchObject({
    qualification: {
      company: "École d’art",
      verdict: "unknown",
      canContinue: false,
    },
  });
  const confirmed = await app.request(path, {
    method: "POST",
    headers: { ...headers, cookie },
    body: JSON.stringify({ url: "studio.example/learn", confirmGithub: true }),
  });
  expect(await confirmed.json()).toMatchObject({
    qualification: {
      company: "École d’art",
      checkedAt: now.toISOString(),
      confirmed: true,
      canContinue: true,
    },
  });
  const other = await app.request(path, {
    method: "POST",
    headers: { ...headers, cookie },
    body: JSON.stringify({ url: "other.internal", confirmGithub: true }),
  });
  expect(await other.json()).toMatchObject({
    qualification: { verdict: "blocked", confirmed: false, canContinue: false },
  });
  for (const candidate of [
    cookie.replace("setup=", "setup=X"),
    await resumeCookie(now, randomUUID()),
    await resumeCookie(new Date(Date.now() - 86401000), secret),
    await resumeCookie(new Date(Date.now() + 3600000), secret),
    "pedicule_setup=garbage",
  ]) {
    const read = await app.request(path, { headers: { cookie: candidate } });
    expect(await read.json()).toEqual({ qualification: null });
  }
});

test("untrusted addresses and forged client verdicts fail before probing", async () => {
  for (const value of [
    { url: "invalid" },
    { url: "user:password@source.example" },
    { url: "https://source.example", canContinue: true },
    { url: "http://127.0.0.1/" },
  ]) {
    const response = await app.request(path, {
      headers,
      method: "POST",
      body: JSON.stringify(value),
    });
    expect(response.status).toBe(400);
    expect(response.headers.has("set-cookie")).toBe(false);
  }
});
