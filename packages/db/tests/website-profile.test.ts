import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  automationModels,
  crawlPage,
  siteDigest,
  websiteProfile,
  type CrawlPage,
  type Supplier,
} from "@repo/contracts";
import {
  currentClaims,
  profileSources,
  readWebsiteProfile,
  requestWebsiteProfile,
  websiteProfilePayload,
  type WebsiteProfileInput,
} from "../src/website-profile";
import type { ProviderCall } from "../src/workflow-provider";

const url = "https://taller.example/es/";
const home = crawlPage.parse({
  url,
  exact: true,
  purpose: "home",
  title: "Taller",
  description: "Mecánica en el barrio",
  h1: "Taller",
  headings: [],
  headingLevels: [],
  language: "es",
  canonical: url,
  brand: "Taller",
  published: null,
  modified: null,
  links: [],
  categories: [],
  navigation: [],
  structuredTypes: [],
  structuredData: [],
  text: "Reparamos bicicletas urbanas.\n Trae tu bicicleta al taller. Otros ofrecen entrega gratuita.",
  wordCount: 12,
  fingerprint: randomUUID(),
});
const service: CrawlPage = {
  ...home,
  url: url + "frenos",
  title: "Frenos",
  purpose: "service",
  text: "Instalamos frenos nuevos y ajustamos la tensión.",
};
const article: CrawlPage = {
  ...home,
  url: url + "noticias",
  title: "En el extranjero",
  purpose: "article",
  text: "Otro taller ofrece reparaciones a domicilio.",
};
const input: WebsiteProfileInput = {
  name: "Taller",
  language: "es",
  home,
  pages: [article, home, service],
  digest: siteDigest.parse({
    totalPages: 3,
    averageWordCount: 12,
    oldestDate: null,
    newestDate: null,
    topSections: [{ path: "es", count: 3 }],
    mostLinkedPages: [
      { url: service.url, title: service.title, inboundLinks: 1 },
    ],
    sampleTitles: ["Taller", "Frenos"],
    categories: [],
    truncated: false,
    charBudget: 6000,
    charLength: 90,
  }),
};
const offering = {
  category: "service",
  subject: "site",
  page: 1,
  value: "Reparación de bicicletas",
  quote: "Reparamos bicicletas urbanas.",
};
const answer = {
  name: "",
  short: "Reparamos bicicletas urbanas.",
  categories: ["Ciclismo", "Ciclismo"],
  tags: ["bici", "bici", "frenos"],
  language: "ES",
  offerings: [offering],
};

function provider(supplier: Supplier): ProviderCall {
  const model = automationModels.find((m) => m.supplier === supplier)!;
  return {
    supplier,
    model: model.model,
    key: randomUUID(),
    proof: randomUUID(),
    operationId: randomUUID(),
    price: {
      id: randomUUID(),
      currency: "USD",
      input: model.input * 1000,
      output: model.output * 1000,
      observation: 0,
      search: 0,
      judgment: 0,
      rendering: 0,
    },
  };
}

test("verified page samples stay within the original origin and folder and omit inferred repository locations", () => {
  const sources = profileSources({
    ...input,
    pages: [
      ...input.pages,
      { ...service, url: "https://cdn.taller.example/es/frenos" },
      { ...service, url: "https://taller.example/especial/frenos" },
      { ...service, url: url + "guessed", exact: false },
    ],
  });
  expect(sources.map((page) => page.url)).toEqual([
    url,
    service.url,
    article.url,
  ]);
  const full = profileSources({
    ...input,
    home: { ...home, text: "x".repeat(12000) },
    pages: Array.from({ length: 100 }, (_, i) => ({
      ...service,
      url: url + i,
      text: "y".repeat(4000),
    })),
  });
  expect(full[0]?.excerpts.join("").length).toBe(6000);
  expect(full.flatMap((p) => p.excerpts).join("").length).toBe(24000);
});

test("each fact preserves its own evidence and excludes competitors, invented quantities and article-only offers", () => {
  const text = JSON.stringify({
    ...answer,
    offerings: [
      offering,
      offering,
      { ...offering, page: 2, value: "Inventado" },
      {
        ...offering,
        subject: "other",
        value: "Entrega gratuita",
        quote: "Otros ofrecen entrega gratuita.",
      },
      {
        ...offering,
        value: "Reparaciones a domicilio",
        page: 3,
        quote: article.text,
      },
      { ...offering, value: "Servimos a 500 clientes" },
      { ...offering, value: "Entregas", quote: "Hacemos entregas." },
    ],
    facts: [{ kind: "feature", subject: "site", page: 2, quote: service.text }],
    writingStyle: [
      {
        ...offering,
        value: "Voz directa",
        quote: "Trae tu bicicleta al taller.",
      },
    ],
  });
  const result = readWebsiteProfile(text, input.name, profileSources(input));
  expect(result).toMatchObject({
    name: input.name,
    language: "es",
    categories: ["Ciclismo"],
    tags: ["bici", "frenos"],
    offerings: [offering.value],
    writingStyle: "Voz directa",
    claims: [
      { kind: "offering", value: offering.value, url, quote: offering.quote },
      {
        kind: "writingStyle",
        value: "Voz directa",
        url,
        quote: "Trae tu bicicleta al taller.",
      },
      {
        kind: "feature",
        url: service.url,
        quote: service.text,
      },
    ],
  });
  expect(websiteProfile.safeParse(result).success).toBe(true);
});

test("customer and voice evidence is distinct from publications and unverified supplementary labels", () => {
  const study = {
    ...home,
    url: url + "informe",
    purpose: "landing" as const,
    text: "Las cifras excluyen las reparaciones parciales.",
  };
  const sources = profileSources({ ...input, pages: [home, study] });
  const result = readWebsiteProfile(
    JSON.stringify({
      ...answer,
      audience: [{ ...offering, value: "Usuarios de bicicletas urbanas" }],
      problems: [{ ...offering, value: "Averías de bicicletas urbanas" }],
      writingStyle: [
        {
          ...offering,
          value: "Tono directo",
          quote: "Trae tu bicicleta al taller.",
        },
      ],
      differentiators: [
        {
          ...offering,
          page: 2,
          value: "Excluye reparaciones parciales",
          quote: study.text,
        },
      ],
      facts: [
        {
          ...offering,
          kind: "feature",
          value: "Entrega de bicicletas a domicilio",
        },
        { kind: "action", subject: "publication", page: 2, quote: study.text },
        {
          kind: "pricing",
          subject: "site",
          page: 1,
          quote: "Gratis para todas las personas.",
        },
        { kind: "unknown", subject: "site", page: 2, quote: study.text },
      ],
    }),
    input.name,
    sources,
  );
  expect(result).toMatchObject({
    audience: "Usuarios de bicicletas urbanas",
    problems: ["Averías de bicicletas urbanas"],
    writingStyle: "Tono directo",
    differentiators: [],
  });
  expect(result?.claims.map((c) => c.kind)).toEqual([
    "offering",
    "audience",
    "problem",
    "writingStyle",
  ]);
  expect(
    readWebsiteProfile(JSON.stringify(answer), input.name, sources),
  ).toMatchObject({
    audience: "",
    problems: [],
    writingStyle: "",
    differentiators: [],
  });
});

test("thin, unparseable or unsupported profiles cannot replace usable descriptions", () => {
  const sources = profileSources(input);
  for (const raw of [
    "",
    "[]",
    "not JSON",
    JSON.stringify([answer]),
    ...[
      { categories: [] },
      { short: "" },
      { offerings: [] },
      { short: "Entregamos en 5 minutos." },
      { offerings: [{ ...offering, page: 100 }] },
    ].map((change) => JSON.stringify({ ...answer, ...change })),
  ]) {
    expect(readWebsiteProfile(raw, input.name, sources)).toBeNull();
  }
  const padded = JSON.stringify({
    ...answer,
    tagline: "Muchas palabras ".repeat(16),
    long: "texto ".repeat(130),
    categories: Array.from({ length: 20 }, (_, i) => "tema " + i),
  });
  const profile = readWebsiteProfile(
    "Resultado\n" + padded + "\nfin",
    input.name,
    sources,
  )!;
  expect(profile.categories).toHaveLength(6);
  expect(profile.tagline.length).toBeLessThanOrEqual(60);
  expect(profile.long.length).toBeLessThanOrEqual(600);
});

test("the same crawl evidence reaches each direct provider's structured format without API credentials", () => {
  const sources = profileSources(input);
  const openai = provider("openai"),
    anthropic = provider("anthropic"),
    gemini = provider("google");
  const open = websiteProfilePayload(openai, input, sources);
  expect(open).toMatchObject({
    model: openai.model,
    store: true,
    background: true,
    metadata: { operationId: openai.operationId, proof: openai.proof },
    text: { format: { name: "website_profile", strict: true } },
  });
  expect(websiteProfilePayload(anthropic, input, sources)).toMatchObject({
    output_config: { format: { type: "json_schema" } },
  });
  expect(websiteProfilePayload(gemini, input, sources)).toMatchObject({
    generationConfig: { responseMimeType: "application/json" },
  });
  for (const call of [openai, anthropic, gemini]) {
    const payload = JSON.stringify(websiteProfilePayload(call, input, sources));
    expect(payload).toContain(offering.quote);
    expect(payload).toContain(service.text);
    expect(payload).not.toContain(call.key);
    expect(payload).not.toContain("web_search");
  }
});

test("empty sources, unsupported routes and invalid response IDs stop before network access", async () => {
  const call = provider("openai");
  expect(
    await requestWebsiteProfile(
      call,
      { ...input, pages: [], home: null },
      null,
    ),
  ).toEqual({ status: "rejected" });
  expect(
    await requestWebsiteProfile(provider("openrouter"), input, null),
  ).toEqual({ status: "rejected" });
  expect(await requestWebsiteProfile(call, input, "resp_invalid/path")).toEqual(
    { status: "uncertain" },
  );
  expect(
    await requestWebsiteProfile(provider("google"), input, "resp_example"),
  ).toEqual({ status: "uncertain" });
});

test("a saved summary only cites current excerpts that still support the displayed fields", () => {
  const profile = readWebsiteProfile(
    JSON.stringify(answer),
    input.name,
    profileSources(input),
  )!;
  expect(currentClaims(profile, input)).toHaveLength(1);
  expect(
    currentClaims({ ...profile, offerings: ["Clases de pintura"] }, input),
  ).toEqual([]);
  expect(
    currentClaims(profile, {
      ...input,
      home: { ...home, text: "Clase de pintura." },
    }),
  ).toEqual([]);
  expect(currentClaims(profile, null)).toEqual([]);
  expect(currentClaims(profile, input)).toEqual(profile.claims);
});

test("product differences show the site's own words even when a summary adds an unrelated benefit", () => {
  const quote = "Trae tu bicicleta al taller.";
  const result = readWebsiteProfile(
    JSON.stringify({
      ...answer,
      differentiators: [
        {
          subject: "site",
          page: 1,
          quote,
          value: "Recogida gratis a domicilio",
        },
        { subject: "site", page: 1, quote: "Inspección gratuita de frenos." },
      ],
    }),
    input.name,
    profileSources(input),
  );
  expect(result?.differentiators).toEqual([quote]);
  expect(result?.claims.at(-1)).toEqual({
    kind: "differentiator",
    value: quote,
    quote,
    url,
  });
});

test("provider length boundaries keep complete sentences and retain the citation for a shortened audience", () => {
  const sentence = "Voz cercana y directa.";
  const writing = (
    sentence +
    " Orienta al cliente.".repeat(2) +
    " Una instrucción".repeat(30)
  ).slice(0, 240);
  const result = readWebsiteProfile(
    JSON.stringify({
      ...answer,
      audience: [
        {
          ...offering,
          value: "Personas que reparan bicicletas. " + "Adultos ".repeat(24),
        },
      ],
      writingStyle: [{ ...offering, value: writing }],
    }),
    input.name,
    profileSources(input),
  )!;
  expect(result.writingStyle).toBe(sentence + " Orienta al cliente.".repeat(2));
  expect(result.audience).toBe("Personas que reparan bicicletas.");
  expect(currentClaims(result, input)).toEqual(result.claims);
  expect(result.claims).toHaveLength(3);
});

test("first-party buttons, pricing page titles and workflow steps cannot become standalone products", () => {
  const quote = "Trae tu bicicleta al taller.";
  const result = readWebsiteProfile(
    JSON.stringify({
      ...answer,
      offerings: [
        {
          ...offering,
          page: 2,
          quote: "Solicitud de presupuesto",
          value: "Presupuesto",
        },
        { ...offering, category: "action", quote, value: quote },
        { ...offering, category: "workflow", quote, value: "Entrega" },
        { ...offering, category: "unknown", quote, value: "Servicio" },
        offering,
      ],
    }),
    input.name,
    profileSources({
      ...input,
      pages: [
        home,
        { ...service, purpose: "pricing", title: "Solicitud de presupuesto" },
      ],
    }),
  );
  expect(result?.offerings).toEqual([offering.value]);
  expect(result?.claims).toHaveLength(1);
});
