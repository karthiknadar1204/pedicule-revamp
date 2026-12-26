import { specificity } from "./library";
import type { RouteSupplier, TopicVariation } from "./providers";
import { isRouter, monitoringProtocol } from "./monitoring-endpoints";
import { portableSchema } from "./model-routing";
import { judgment } from "./analysis";
import {
  profileEvidence,
  offeringKinds,
  secondaryKinds,
  websiteProfileLimits as limits,
} from "./website-profile";

type RequestInput = {
  purpose: "measurement" | "onboarding" | "assessment" | "website-profile";
  variation?: TopicVariation;
  question: string;
  instructions: string;
  model: string;
  search: boolean;
  market: string;
  outputTokens: number;
};

const country = new Map([
  ["India", "IN"],
  ["Canada", "CA"],
  ["United States", "US"],
  ["United Kingdom", "GB"],
  ["Australia", "AU"],
]);

const field = (minLength: number, maxLength: number) => ({
  type: "string",
  minLength,
  maxLength,
});

function object(properties: Record<string, object>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

function variationFormat(count: number) {
  return {
    type: "json_schema",
    name: "topic_variations",
    strict: true,
    schema: object({
      items: {
        type: "array",
        minItems: count,
        maxItems: count,
        items: object({
          question: field(1, 400),
          specificity: { type: "string", enum: specificity.options },
        }),
      },
    }),
  };
}

const proposalFormat = {
  type: "json_schema",
  name: "website_suggestions",
  strict: true,
  schema: object({
    company: field(1, 160),
    description: field(1, 1000),
    items: {
      type: "array",
      minItems: 2,
      maxItems: 4,
      items: object({
        product: field(1, 120),
        buyer: field(1, 120),
        topic: field(1, 120),
        question: field(1, 1000),
        competitor: field(0, 120),
        evidence: field(1, 1000),
      }),
    },
  }),
};

const assessmentFormat = {
  type: "json_schema",
  name: "company_assessment",
  strict: true,
  schema: object({
    items: {
      type: "array",
      minItems: 1,
      maxItems: 8,
      items: object({
        name: field(1, 160),
        tone: { type: "string", enum: judgment.shape.tone.options },
        recommended: { type: ["boolean", "null"] },
        excerpt: { type: ["string", "null"] },
      }),
    },
  }),
};

const citation = {
  subject: {
    type: "string",
    enum: ["site", "other", "publication", "unknown"],
  },
  page: { type: "integer", minimum: 1 },
  quote: field(6, limits.claims.length),
};
const websiteFormat = {
  type: "json_schema",
  name: "website_profile",
  strict: true,
  schema: object({
    name: field(0, limits.name),
    tagline: field(0, limits.tagline),
    short: field(1, limits.short),
    long: field(0, limits.long),
    language: field(0, limits.language),
    categories: {
      type: "array",
      minItems: 1,
      maxItems: limits.categories.count,
      items: field(1, limits.categories.length),
    },
    tags: {
      type: "array",
      maxItems: limits.tags.count,
      items: field(1, limits.tags.length),
    },
    ...Object.fromEntries(
      Object.entries(profileEvidence).map(([key, rule]) => [
        key,
        {
          type: "array",
          maxItems: rule.max,
          items:
            rule.kind === "differentiator"
              ? object({
                  ...citation,
                  quote: field(6, limits.differentiators.length),
                })
              : object({
                  ...citation,
                  ...(rule.kind === "offering" && {
                    category: {
                      type: "string",
                      enum: [...offeringKinds, "action", "workflow", "other"],
                      description:
                        "Classify the quoted item itself. Calls to action, trial buttons, contact and quote requests are actions. Steps in using a product are workflows.",
                    },
                  }),
                  value:
                    rule.kind === "writingStyle"
                      ? {
                          ...field(1, limits.offerings.length),
                          description:
                            "Describe voice, vocabulary and sentence structure in your own words. Explain how an editor can reproduce them. The exact example belongs in quote alone.",
                        }
                      : field(1, limits.offerings.length),
                }),
        },
      ]),
    ),
    facts: {
      type: "array",
      maxItems: 5,
      items: object({
        ...citation,
        kind: { type: "string", enum: secondaryKinds },
      }),
    },
  }),
};

function format(input: RequestInput) {
  if (input.purpose === "website-profile") return websiteFormat;
  if (input.purpose === "assessment") return assessmentFormat;
  if (input.purpose !== "onboarding") return null;
  return input.variation
    ? variationFormat(input.variation.count)
    : proposalFormat;
}

function responseRequest(input: RequestInput, direct: boolean, probe: boolean) {
  const location = country.get(input.market);
  if (input.search && !location) return null;
  const output = format(input);
  const tool = direct
    ? {
        type: "web_search",
        search_context_size: "low",
        user_location: { type: "approximate", country: location },
      }
    : {
        type: input.model.startsWith("google/")
          ? "web_search"
          : "web_search_preview",
      };
  return {
    model: input.model,
    ...(direct && !probe
      ? { background: true, store: true, service_tier: "default" }
      : { store: false }),
    instructions: input.instructions,
    input: input.question,
    max_output_tokens: input.outputTokens,
    ...(output && { text: { format: output } }),
    ...(input.search && {
      tools: [tool],
      tool_choice: "required",
      ...(direct && {
        max_tool_calls: 1,
        include: ["web_search_call.action.sources"],
      }),
    }),
  };
}

function buildRequest(
  supplier: RouteSupplier,
  input: RequestInput,
  probe: boolean,
) {
  const { model, instructions, question, outputTokens, search } = input;
  const output = format(input);
  if (output && (search || isRouter(supplier))) return null;
  const protocol = monitoringProtocol(supplier, model);
  switch (protocol) {
    case "responses":
      return responseRequest(input, supplier === "openai", probe);
    case "chat":
      if (search) return null;
      return {
        model,
        messages: [
          { role: "system", content: instructions },
          { role: "user", content: question },
        ],
        max_tokens: outputTokens,
        ...(supplier === "openrouter" && {
          provider: {
            only: [model.startsWith("google/") ? "google-vertex" : "openai"],
            allow_fallbacks: false,
            require_parameters: true,
          },
          plugins: [],
        }),
      };
    case "messages":
      return {
        model,
        system: instructions,
        messages: [{ role: "user", content: question }],
        max_tokens: outputTokens,
        ...(supplier === "openrouter" && {
          provider: { only: ["anthropic"], allow_fallbacks: false },
        }),
        ...(output && {
          output_config: {
            format: {
              type: "json_schema",
              schema: portableSchema(output.schema, true),
            },
          },
        }),
        ...(search && {
          tools: [
            { name: "web_search", type: "web_search_20250305", max_uses: 1 },
          ],
          tool_choice: { type: "tool", name: "web_search" },
        }),
      };
    case "gemini":
      return {
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: "user", parts: [{ text: question }] }],
        generationConfig: {
          maxOutputTokens: outputTokens,
          candidateCount: 1,
          ...(output && {
            responseMimeType: "application/json",
            responseJsonSchema: portableSchema(output.schema, false),
          }),
        },
        ...(search && { tools: [{ google_search: {} }] }),
      };
    case "agent":
      if (output) return null;
      return {
        model,
        instructions,
        input: question,
        max_output_tokens: outputTokens,
        max_steps: search ? 2 : 1,
        ...(search && { tools: [{ type: "web_search" }] }),
        tool_choice: search ? "required" : "none",
        store: false,
      };
    default:
      return null;
  }
}

export function directRequestBody(
  supplier: RouteSupplier,
  input: RequestInput,
) {
  return buildRequest(supplier, input, false);
}

export function verificationBody(
  supplier: RouteSupplier,
  model: string,
  search: boolean,
) {
  return buildRequest(
    supplier,
    {
      purpose: "measurement",
      model,
      search,
      question: search
        ? "Find one headline published today. Cite the source URL."
        : "Reply with OK.",
      instructions: "Answer as briefly as possible.",
      market: "United States",
      outputTokens: search ? 512 : 64,
    },
    true,
  );
}

const encoder = new TextEncoder();

export function fitsInputLimit(body: string, inputTokens: number) {
  return encoder.encode(body).byteLength + 64 <= inputTokens;
}

export function fitsDirectInput(
  supplier: RouteSupplier,
  input: RequestInput,
  inputTokens: number,
) {
  const body = directRequestBody(supplier, input);
  return body !== null && fitsInputLimit(JSON.stringify(body), inputTokens);
}
