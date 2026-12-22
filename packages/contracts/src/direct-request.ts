import { specificity } from "./library";
import type { RouteSupplier, TopicVariation } from "./providers";
import { judgment } from "./analysis";

type RequestInput = {
  purpose: "measurement" | "onboarding" | "assessment";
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

const sources = "web_search_call.action.sources";
function openAIOptions(input: RequestInput) {
  if (input.purpose === "assessment")
    return input.search ? null : { text: { format: assessmentFormat } };
  const location = country.get(input.market);
  const onboarding = input.purpose === "onboarding";
  if (input.search && (!location || onboarding)) {
    return null;
  }
  return input.search
    ? {
        tools: [
          {
            type: "web_search",
            search_context_size: "low",
            user_location: { type: "approximate", country: location },
          },
        ],
        max_tool_calls: 1,
        tool_choice: "required",
        include: [sources],
      }
    : onboarding
      ? {
          text: {
            format: input.variation
              ? variationFormat(input.variation.count)
              : proposalFormat,
          },
        }
      : {};
}

function openAIRequestBody(input: RequestInput) {
  const options = openAIOptions(input);
  if (!options) return null;
  return {
    model: input.model,
    background: true,
    store: true,
    service_tier: "default",
    instructions: input.instructions,
    input: input.question,
    max_output_tokens: input.outputTokens,
    ...options,
  };
}

export const routerModel = "openai/gpt-5.4-mini";
export const routerMaxPrice = { prompt: 0.75, completion: 4.5, request: 0 };

export function directRequestBody(
  supplier: RouteSupplier,
  input: RequestInput,
) {
  if (supplier === "openai") return openAIRequestBody(input);
  if (input.search || input.purpose !== "measurement") return null;
  const { model, instructions, question, outputTokens } = input;
  switch (supplier) {
    case "openrouter":
      if (model !== routerModel) return null;
      return {
        model,
        messages: [
          { role: "system", content: instructions },
          { role: "user", content: question },
        ],
        max_tokens: outputTokens,
        provider: {
          only: ["openai"],
          allow_fallbacks: false,
          require_parameters: true,
          max_price: {
            prompt: String(routerMaxPrice.prompt),
            completion: String(routerMaxPrice.completion),
            request: String(routerMaxPrice.request),
          },
        },
        plugins: [],
      };
    case "anthropic":
      return {
        model,
        system: instructions,
        messages: [{ role: "user", content: question }],
        max_tokens: outputTokens,
      };
    case "google":
      return {
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: "user", parts: [{ text: question }] }],
        generationConfig: {
          maxOutputTokens: outputTokens,
          candidateCount: 1,
        },
      };
    case "perplexity":
      return {
        model,
        instructions,
        input: question,
        max_output_tokens: outputTokens,
        max_steps: 1,
        tool_choice: "none",
        store: false,
      };
    default:
      return null;
  }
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
