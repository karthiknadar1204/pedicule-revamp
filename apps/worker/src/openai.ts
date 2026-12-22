import type { ObservationRoute, PriceVersion } from "@repo/contracts";
import type { checkRunner } from "@repo/db";

type Runner = ReturnType<typeof checkRunner>;
export type Submission = Parameters<Runner["record"]>[2];
export type Completion = Parameters<Runner["complete"]>[2];

export type RequestSpec = {
  route: ObservationRoute;
  repeat: number;
  language: string;
  attemptId: string;
  purpose: "measurement" | "onboarding";
  question: string;
  instructions: string;
  model: string;
  search: boolean;
  market: string;
  inputTokens: number;
  outputTokens: number;
  entities: { name: string; aliases: string[]; exclusions: string[] }[];
  price: PriceVersion;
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

const sources = "web_search_call.action.sources";
export function openAIOptions(input: RequestSpec) {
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
      ? { text: { format: proposalFormat } }
      : {};
}
