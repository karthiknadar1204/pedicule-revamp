import { test, expect } from "bun:test";
import {
  groundedProfile,
  siteSamples,
  nativePattern,
} from "../src/site-intelligence";
import { crawlPage } from "@repo/contracts";

test("business facts retain original non-English quotations, reject wrong sources and stay in the project", () => {
  const site = "https://www.studio.example/taller/";
  const page = crawlPage.parse({
    url: site,
    title: "Taller de bicicletas",
    description: null,
    canonical: site,
    language: "es",
    purpose: "home",
    headings: [],
    subject: null,
    links: [],
    facts: [],
    fingerprint: "0".repeat(64),
    text: "Reparamos bicicletas urbanas. Ajustamos los frenos y el cambio en nuestra tienda.",
  });
  const pages = siteSamples(site, [
    page,
    { ...page, url: "https://www.studio.example/otro" },
  ]);
  expect(pages).toHaveLength(1);
  const result = groundedProfile(pages, {
    language: "es",
    topics: ["Ciclismo urbano"],
    facts: [
      {
        kind: "positioning",
        value: "Reparación de bicicletas",
        page: 1,
        quote: "Reparamos bicicletas urbanas.",
      },
      {
        kind: "feature",
        value: "Servicio de frenos",
        page: 1,
        quote: "Ajustamos los frenos y el cambio en nuestra tienda.",
      },
      {
        kind: "feature",
        value: "Reparación a domicilio",
        page: 1,
        quote: "Reparamos bicicletas a domicilio.",
      },
      {
        kind: "product",
        value: "Otra tienda",
        page: 2,
        quote: "Taller de bicicletas",
      },
    ],
  });
  expect(result.facts).toHaveLength(2);
  expect(result.facts[1]?.source).toBe(site);
  expect(result.products).toEqual([]);
  expect(() =>
    groundedProfile(pages, { language: "es", topics: [], facts: [] }),
  ).toThrow();
});

test("new editorial routes preserve the website folder and avoid existing routes", () => {
  const site = "https://example.org/es/";
  const reserved = ["/es/blog", "/es/ayuda/envio"];
  expect(
    nativePattern(site, reserved, [
      "../escape",
      "api",
      "blog",
      "ayuda",
      "guias",
    ]),
  ).toBe("/es/guias/{slug}");
  expect(
    nativePattern(site, reserved, ["blog", "//bad", "admin", "%2e", ""]),
  ).toBeNull();
});
