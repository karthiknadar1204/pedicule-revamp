import { expect, test } from "bun:test";
import { extractSources } from "@repo/contracts";
import { completeCollection, submitCollection } from "../src/collection";

type Request = Parameters<typeof completeCollection>[1];

function request(id: string): Request {
  const model = id === "google-overview" ? "Google Search" : "Web app";
  return {
    route: {
      id,
      assistant: id,
      model,
      channel: "app",
      supplier: "dataforseo",
      search: true,
      capabilityVersion: 2,
      login: "unknown",
    },
    funding: "customer",
    model,
    repeat: 1,
    language: "en",
    attemptId: crypto.randomUUID(),
    purpose: "measurement",
    question: "albert einstein",
    instructions: "",
    search: true,
    market: "United States",
    inputTokens: 1024,
    outputTokens: 512,
    entities: [],
    price: {
      id: id + "-v1",
      currency: "USD",
      input: 0,
      output: 0,
      search: 0,
      observation: 4000,
      judgment: 0,
      rendering: 0,
    },
  };
}

function receipt(input: Request, path: string, result: object) {
  return JSON.stringify({
    status_code: 20000,
    cost: 0.004,
    tasks_count: 1,
    tasks_error: 0,
    tasks: [
      {
        id: crypto.randomUUID(),
        status_code: 20000,
        cost: 0.004,
        result_count: 1,
        path: path.split("/"),
        data: { tag: input.attemptId },
        result: [
          {
            keyword: input.question,
            language_code: input.language,
            location_code: 2840,
            datetime: "2026-02-19 13:22:39 +00:00",
            ...result,
          },
        ],
      },
    ],
  });
}

test("ChatGPT and Gemini preserve supplier sources independently of login, queries and web search evidence", () => {
  const source = {
    url: "https://en.wikipedia.org/wiki/Albert_Einstein",
    title: "Albert Einstein",
  };
  for (const [id, product] of [
    ["app", "chat_gpt"],
    ["gemini-app", "gemini"],
  ] as const) {
    const input = request(id);
    const path = "v3/ai_optimization/" + product + "/llm_scraper/live/advanced";
    const raw = receipt(input, path, {
      markdown: "Albert Einstein",
      sources: [source],
      search_results: id === "app" ? [source] : null,
      items: [{ sources: [source] }],
    });
    const result = completeCollection(raw, input);
    expect(result).toMatchObject({
      outcome: "answered",
      costMicros: 4000,
      capture: {
        searchRan: id === "app" ? true : null,
        observedMarket: null,
        observedLogin: null,
        queriesCaptured: null,
        citationsComplete: true,
      },
      answer: { text: "Albert Einstein", citations: [source] },
    });
    expect(result.answer?.citations).toHaveLength(1);
    expect(completeCollection(raw, request(id)).outcome).toBe(
      "unknown_submission",
    );
    const missing = receipt(input, path, { markdown: "Text" });
    expect(
      completeCollection(missing, input).capture?.citationsComplete,
    ).toBeNull();
    const unresolved = receipt(input, path, {
      markdown: "Text",
      sources: [
        {
          url: "https://vertexaisearch.cloud.google.com/redirect",
          domain: "example.org",
        },
      ],
    });
    expect(completeCollection(unresolved, input).capture).toMatchObject({
      citationsComplete: false,
      domains: ["example.org"],
    });
  }
});

test("Google distinguishes absent overviews from answers and rejects mismatched markets", () => {
  const input = request("google-overview");
  const path = "v3/serp/google/organic/advanced/live";
  const page = {
    type: "organic",
    check_url: "https://www.google.com/search?q=albert%20einstein&hl=en&gl=US",
    items_count: 1,
  };
  const organic = {
    ...page,
    item_types: ["organic"],
    items: [
      { type: "organic", url: "https://en.wikipedia.org/wiki/Albert_Einstein" },
    ],
  };
  expect(
    completeCollection(receipt(input, path, organic), input),
  ).toMatchObject({
    outcome: "no_overview",
    costMicros: 4000,
    answer: null,
    capture: { observedMarket: "United States", observedLogin: null },
  });
  const overview = {
    ...page,
    item_types: ["ai_overview"],
    items: [
      {
        type: "ai_overview",
        items: [
          {
            type: "ai_overview_element",
            text: "Albert Einstein",
            references: [],
          },
        ],
      },
    ],
  };
  expect(
    completeCollection(receipt(input, path, overview), input),
  ).toMatchObject({
    outcome: "answered",
    answer: { text: "Albert Einstein" },
    capture: { citationsComplete: true, searchRan: true },
  });
  for (const mismatch of [
    { location_code: 2356 },
    { check_url: page.check_url.replace("US", "IN") },
    { keyword: "other person" },
  ]) {
    expect(
      completeCollection(
        receipt(input, path, { ...organic, ...mismatch }),
        input,
      ).outcome,
    ).toBe("failed");
  }
});

test("Google credits resolved publishers and leaves redirect-only references unattributed", () => {
  const input = request("google-overview");
  const publisher = {
    url: "https://publisher.org/page",
    domain: "publisher.org",
  };
  const redirects = [
    { url: "https://google.com/goto?url=opaque", domain: "google.com" },
    {
      url: "https://www.google.co.uk/url?q=opaque",
      domain: "WWW.Google.co.uk",
    },
    {
      url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/opaque",
      domain: "vertexaisearch.cloud.google.com",
    },
  ];
  for (const references of [
    [publisher],
    redirects,
    [publisher, ...redirects],
  ]) {
    const raw = receipt(input, "v3/serp/google/organic/live/advanced", {
      type: "organic",
      check_url:
        "https://www.google.com/search?q=albert%20einstein&hl=en&gl=US",
      items: [
        {
          type: "ai_overview",
          items: [{ text: "See " + redirects[0]!.url, references }],
        },
      ],
    });
    const { answer, capture } = completeCollection(raw, input);
    expect(capture).toMatchObject({
      citationsComplete: references.length === 1,
      domains: [],
      observedLogin: null,
    });
    expect(answer?.bodyLinks).toEqual([]);
    expect(
      extractSources(answer!, capture).sources.map(({ host }) => host),
    ).toEqual(references.includes(publisher) ? ["publisher.org"] : []);
  }
});

test("unknown sessions are limited to approved US customer routes", async () => {
  const input = request("app");
  for (const blocked of [
    request("google-mode"),
    { ...input, market: "India" },
    { ...input, funding: "trial" as const },
    {
      ...input,
      route: { ...input.route, login: "signed-out" as const },
      funding: "managed" as const,
    },
  ]) {
    expect(await submitCollection(blocked, "")).toEqual({
      state: "rejected",
      error: "UNSUPPORTED_PLAN",
    });
  }
});
