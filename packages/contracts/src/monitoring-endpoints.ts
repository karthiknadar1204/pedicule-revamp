import type { RouteSupplier } from "./providers";

export const routerModel = "openai/gpt-5.4-mini";

export function isRouter(supplier: string) {
  return (
    supplier === "openrouter" ||
    supplier === "merge" ||
    supplier === "concentrate"
  );
}

export function monitoringProtocol(supplier: RouteSupplier, model: string) {
  switch (supplier) {
    case "typesafe":
    case "dataforseo":
      return null;
    case "anthropic":
      return "messages";
    case "openai":
      return "responses";
    case "google":
      return "gemini";
    case "perplexity":
      return "agent";
    case "openrouter":
      if (model === routerModel || model === "google/gemini-3.1-flash-lite")
        return "chat";
      return model === "anthropic/claude-haiku-4.5" ? "messages" : null;
    case "concentrate":
    case "merge":
      if (model === routerModel) return "responses";
      if (model === "google/gemini-3.1-flash-lite")
        return supplier === "concentrate" ? "responses" : "chat";
      return model === "anthropic/claude-haiku-4-5" ? "messages" : null;
  }
}

export function monitoringEndpoint(
  supplier: RouteSupplier,
  model: string,
  key: string,
) {
  const protocol = monitoringProtocol(supplier, model);
  if (!protocol) return null;
  const extra: Record<string, string> =
    supplier === "merge" ? { "X-Merge-Include-Routing": "true" } : {};
  const bearer: Record<string, string> = {
    ...extra,
    Authorization: "Bearer " + key,
  };
  const anthropic: Record<string, string> = {
    ...extra,
    "x-api-key": key,
    "anthropic-version": "2023-06-01",
  };
  const google: Record<string, string> = { "x-goog-api-key": key };
  switch (supplier) {
    case "openai":
      return { url: "https://api.openai.com/v1/responses", headers: bearer };
    case "anthropic":
      return {
        url: "https://api.anthropic.com/v1/messages",
        headers: anthropic,
      };
    case "google":
      return {
        url:
          "https://generativelanguage.googleapis.com/v1beta/models/" +
          encodeURIComponent(model) +
          ":generateContent",
        headers: google,
      };
    case "perplexity":
      return { url: "https://api.perplexity.ai/v1/agent", headers: bearer };
    case "openrouter":
      return protocol === "messages"
        ? { url: "https://openrouter.ai/api/v1/messages", headers: anthropic }
        : {
            url: "https://openrouter.ai/api/v1/chat/completions",
            headers: bearer,
          };
    case "concentrate":
      return protocol === "messages"
        ? {
            url: "https://api.concentrate.ai/v1/messages",
            headers: { ...bearer, "anthropic-version": "2023-06-01" },
          }
        : { url: "https://api.concentrate.ai/v1/responses", headers: bearer };
    case "merge":
      return protocol === "messages"
        ? {
            url: "https://api-gateway.merge.dev/v1/anthropic/v1/messages",
            headers: anthropic,
          }
        : {
            url:
              "https://api-gateway.merge.dev/v1/openai/" +
              (protocol === "chat" ? "chat/completions" : "responses"),
            headers: bearer,
          };
    default:
      return null;
  }
}
