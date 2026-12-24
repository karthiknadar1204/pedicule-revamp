import {
  automationModel,
  defaultAutomationModel,
  isRouter,
  count,
  monitoringEndpoint,
  monitoringId,
  monitoringOutput,
  monitoringUsage,
  nonblank,
  object as isObject,
  records,
  portableSchema,
  routedCostMicros,
  type ModelRoute,
  type ObjectFields as Fields,
} from "@repo/contracts";

function object(value: unknown): Fields {
  if (!isObject(value)) throw new Error("Invalid model payload");
  return value;
}

function tokens(value: unknown): number {
  if (!count(value)) throw new Error("Invalid model usage");
  return value;
}

function text(value: unknown): string {
  if (!nonblank(value)) throw new Error("Missing model field");
  return value;
}

function content(input: unknown) {
  if (typeof input === "string") return [{ text: input }];
  const [message, ...rest] = records(input);
  if (!message || message.role !== "user" || rest.length)
    throw new Error("Unsupported model conversation");
  return records(message.content).map((part) => {
    if (part.type === "input_text") return { text: text(part.text) };
    if (part.type !== "input_image") throw new Error("Unsupported model input");
    const url = text(part.image_url);
    const match =
      /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
        url,
      );
    if (!match) throw new Error("Model images must be embedded");
    return { url, mimeType: match[1]!, data: match[2]! };
  });
}

export function modelRequest(route: ModelRoute, body: string): Fields {
  const { model, supplier, vision, search } = automationModel(route);
  const input = object(JSON.parse(body));
  const instructions = text(input.instructions);
  const max = tokens(input.max_output_tokens);
  const parts = content(input.input);
  const format = input.text ? object(object(input.text).format) : null;
  const tools = records(input.tools ?? []);
  if (!max || !parts.length || (!vision && parts.some((part) => part.url)))
    throw new Error("Unsupported model input");
  if (format && format.type !== "json_schema")
    throw new Error("Unsupported output format");
  if (
    tools.length &&
    (!search || tools.length > 1 || tools[0]?.type !== "web_search")
  )
    throw new Error("Unsupported search route");
  if (supplier === "anthropic") {
    if (tools.length && format)
      throw new Error("Claude search citations require unstructured output");
    const blocks = parts.map((part) =>
      part.url
        ? {
            type: "image",
            source: {
              type: "base64",
              media_type: part.mimeType,
              data: part.data,
            },
          }
        : { type: "text", text: part.text },
    );
    return {
      model,
      system: instructions,
      max_tokens: max,
      messages: [{ role: "user", content: blocks }],
      ...(format && {
        output_config: {
          format: {
            type: "json_schema",
            schema: portableSchema(format.schema, true),
          },
        },
      }),
      ...(tools.length && {
        tools: [
          { type: "web_search_20250305", name: "web_search", max_uses: 1 },
        ],
        tool_choice: { type: "tool", name: "web_search" },
      }),
    };
  }
  if (supplier === "google") {
    const blocks = parts.map((part) =>
      part.url
        ? { inlineData: { mimeType: part.mimeType, data: part.data } }
        : { text: part.text },
    );
    return {
      systemInstruction: { parts: [{ text: instructions }] },
      contents: [{ role: "user", parts: blocks }],
      generationConfig: {
        candidateCount: 1,
        maxOutputTokens: max,
        ...(format && {
          responseMimeType: "application/json",
          responseJsonSchema: portableSchema(format.schema, false),
        }),
      },
      ...(tools.length && { tools: [{ googleSearch: {} }] }),
    };
  }
  if (supplier === "openrouter") {
    const blocks = parts.map((part) =>
      part.url
        ? { type: "image_url", image_url: { url: part.url } }
        : { type: "text", text: part.text },
    );
    return {
      model,
      max_tokens: max,
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: blocks },
      ],
      provider: {
        only: ["openai"],
        allow_fallbacks: false,
        require_parameters: true,
      },
      plugins: [],
      ...(format && {
        response_format: {
          type: "json_schema",
          json_schema: {
            name: text(format.name),
            strict: true,
            schema: object(format.schema),
          },
        },
      }),
    };
  }
  if (
    supplier !== "openai" &&
    supplier !== "concentrate" &&
    supplier !== "merge"
  )
    throw new Error("Unsupported model supplier");
  return {
    model,
    store: false,
    instructions,
    input: input.input,
    max_output_tokens: max,
    reasoning: { effort: "none" },
    ...(input.service_tier === "default" && { service_tier: "default" }),
    ...(format && { text: { format } }),
    ...(tools.length && {
      tools: [
        {
          type: supplier === "openai" ? "web_search" : "web_search_preview",
          search_context_size: "medium",
        },
      ],
      tool_choice: "required",
      ...(supplier === "openai" && {
        max_tool_calls: 1,
        include: ["web_search_call.action.sources"],
      }),
    }),
  };
}

function matchesRoute(route: ModelRoute, actual: string) {
  if (actual === route.model) return true;
  if (route.supplier === "google") return actual === route.model + "-001";
  if (!isRouter(route.supplier)) return false;
  const direct = route.model.replace(/^openai\//, "");
  const model = actual.replace(/^openai\//, "");
  return (
    model === direct ||
    (model === defaultAutomationModel.model && model.startsWith(direct + "-"))
  );
}

export function modelResponse(
  route: ModelRoute,
  raw: unknown,
  receivedAt: number,
) {
  const spec = automationModel(route);
  const data = object(raw);
  const id = text(monitoringId(spec, data));
  const actual = text(
    route.supplier === "google" ? data.modelVersion : data.model,
  );
  if (!matchesRoute(route, actual) || !/^[a-zA-Z0-9_.:-]{1,256}$/.test(id))
    throw new Error("Unrecognized provider receipt");
  const usage = monitoringUsage(
    spec,
    { input: spec.input * 1000, output: spec.output * 1000 },
    data,
  );
  if (!usage) throw new Error("Missing usage");
  const { inputTokens, outputTokens, cachedTokens, searchCalls } = usage;
  const counts = object(data.usage ?? data.usageMetadata);
  const total = tokens(inputTokens + outputTokens);
  if (
    (counts.total_tokens !== undefined || spec.supplier === "openai") &&
    total !== counts.total_tokens
  )
    throw new Error("Inconsistent usage");
  const billed = routedCostMicros(spec.supplier, counts, data.routing);
  const timestamp = tokens(data.created_at ?? data.created ?? receivedAt);
  const output = monitoringOutput(spec, { ...data, created_at: timestamp });
  const complete = "text" in output && output.text.trim().length > 0;
  const reason =
    "refused" in output
      ? "content_filter"
      : "error" in output && output.error === "OUTPUT_LIMIT"
        ? "max_output_tokens"
        : "incomplete";
  const blocks: Fields[] = [];
  if (complete) {
    for (const action of output.searches ?? []) {
      blocks.push({
        type: "web_search_call",
        action: {
          type: action.type,
          queries: action.queries,
          sources: action.urls.map((url) => ({ url })),
        },
      });
    }
    const annotations =
      output.citations?.map(({ url, title, start, end }) => ({
        type: "url_citation",
        url,
        title,
        start_index: start,
        end_index: end,
      })) ?? [];
    blocks.push({
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text: output.text, annotations }],
    });
  }
  return {
    object: "response",
    id,
    model: route.model,
    upstream_model: actual,
    created_at: timestamp,
    status: complete ? "completed" : "incomplete",
    ...(!complete && { incomplete_details: { reason } }),
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: total,
      input_tokens_details: { cached_tokens: cachedTokens },
      ...(billed !== undefined && { billed_micros: billed }),
    },
    output: blocks,
    tool_usage: { web_search: { num_requests: searchCalls } },
  };
}

export async function executeModel(
  route: ModelRoute,
  key: string,
  requestId: string,
  body: string,
  signal: AbortSignal,
): Promise<Response> {
  const endpoint = monitoringEndpoint(route.supplier, route.model, key);
  if (!endpoint || !key || !requestId)
    throw new Error("Missing model connection");
  try {
    const response = await fetch(endpoint.url, {
      method: "POST",
      headers: {
        ...endpoint.headers,
        "Content-Type": "application/json",
        "X-Client-Request-Id": requestId,
      },
      body: JSON.stringify(modelRequest(route, body)),
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return new Response(null, { status: response.status });
    }
    return Response.json(
      modelResponse(
        route,
        await response.json(),
        Math.floor(Date.now() / 1000),
      ),
    );
  } catch {
    throw new Error("Model request could not be confirmed");
  }
}
