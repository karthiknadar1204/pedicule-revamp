import {
  count,
  jevModel,
  isRouter,
  matchesRoute,
  monitoringEndpoint,
  monitoringId,
  monitoringOutput,
  monitoringUsage,
  nonblank,
  object,
  verificationBody,
  type ObjectFields,
  type Supplier,
  type Usage,
} from "@repo/contracts";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { providerCapabilities } from "./check-schema";
import { priceVersions } from "./provider-schema";
import { type Tx, WorkspaceError } from "./tenant";

type Target = {
  id: string;
  model: string;
  search: boolean;
  price: { input: number; output: number };
};

export async function verificationTargets(
  tx: Tx,
  supplier: Supplier,
  targetId: string | undefined,
) {
  if (targetId && !isRouter(supplier))
    throw new WorkspaceError(400, "INVALID_INPUT");
  if (supplier === "dataforseo" || supplier === "typesafe") return [];
  const catalog = await tx
    .select({
      id: providerCapabilities.id,
      settings: providerCapabilities.settings,
      price: priceVersions.rates,
    })
    .from(providerCapabilities)
    .innerJoin(
      priceVersions,
      and(
        eq(priceVersions.id, providerCapabilities.rate),
        eq(priceVersions.targetId, providerCapabilities.id),
      ),
    )
    .where(
      and(
        isNotNull(providerCapabilities.permissionAt),
        sql`${providerCapabilities.settings}->>'supplier'=${supplier}`,
      ),
    );
  const allowed = catalog
    .filter(({ id, settings }) =>
      targetId ? id === targetId : !settings.search,
    )
    .map(({ id, settings, price }) => ({
      id,
      model: settings.model,
      search: settings.search,
      price,
    }))
    .sort((a, b) => a.price.input - b.price.input);
  if (!allowed.length) throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  if (!targetId && isRouter(supplier))
    return allowed.filter((t) => t.model.startsWith("openai/"));
  return allowed;
}

async function metadata(url: string, headers: Record<string, string>) {
  const response = await fetch(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) {
    await response.body?.cancel();
    const retry =
      response.status === 408 ||
      response.status === 429 ||
      response.status >= 500;
    return { data: null, retry };
  }
  const data: unknown = await response.json();
  return { data: object(data) ? data : null, retry: false };
}

async function dataForSeo(key: string) {
  const { data: account } = await metadata(
    "https://api.dataforseo.com/v3/appendix/user_data",
    { Authorization: "Basic " + Buffer.from(key).toString("base64") },
  );
  const task = Array.isArray(account?.tasks) ? account.tasks[0] : null;
  if (
    account?.status_code !== 20000 ||
    account.tasks_error !== 0 ||
    !object(task) ||
    task.status_code !== 20000 ||
    !Array.isArray(task.result) ||
    !object(task.result[0]) ||
    !nonblank(task.result[0].login) ||
    task.result[0].login.toLowerCase() !== key.split(":")[0]?.toLowerCase()
  )
    return [];
  return ["Web app", "Google Search"];
}

export async function modelAccess(
  supplier: Supplier,
  key: string,
  model: string,
): Promise<"ready" | "rejected" | "retry"> {
  if (supplier === "typesafe") {
    const { data, retry } = await metadata(
      "https://api.typesafe.ai/v1/models",
      { Authorization: "Bearer " + key },
    );
    if (retry) return "retry";
    return Array.isArray(data?.models) &&
      data.models.some((row) => object(row) && row.name === model)
      ? "ready"
      : "rejected";
  }
  const id = encodeURIComponent(model);
  if (supplier === "google") {
    const { data, retry } = await metadata(
      "https://generativelanguage.googleapis.com/v1beta/models/" + id,
      { "x-goog-api-key": key },
    );
    if (retry) return "retry";
    return data?.name === "models/" + model &&
      Array.isArray(data.supportedGenerationMethods) &&
      data.supportedGenerationMethods.includes("generateContent")
      ? "ready"
      : "rejected";
  }
  if (supplier !== "anthropic" && supplier !== "openai") return "rejected";
  const { data, retry } =
    supplier === "anthropic"
      ? await metadata("https://api.anthropic.com/v1/models/" + id, {
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        })
      : await metadata("https://api.openai.com/v1/models/" + id, {
          Authorization: "Bearer " + key,
        });
  if (retry) return "retry";
  return data?.id === model ? "ready" : "rejected";
}

async function accessible(supplier: Supplier, key: string, targets: Target[]) {
  if (isRouter(supplier)) return targets;
  const auth = { Authorization: "Bearer " + key };
  if (supplier === "perplexity") {
    const { data: result } = await metadata(
      "https://api.perplexity.ai/v1/models",
      auth,
    );
    const rows = result?.data;
    return targets.filter(
      (t) =>
        Array.isArray(rows) &&
        rows.some((row) => object(row) && row.id === t.model),
    );
  }
  const access = await Promise.all(
    targets.map(({ model }) => modelAccess(supplier, key, model)),
  );
  return targets.filter((_, i) => access[i] === "ready");
}

export function validVerification(
  route: { supplier: Supplier; model: string; search: boolean },
  data: ObjectFields,
  usage: Usage,
) {
  try {
    const result = monitoringOutput(route, data);
    if (
      !("text" in result) ||
      !nonblank(result.text) ||
      !nonblank(result.model) ||
      !matchesRoute(route, result.model)
    )
      return false;
    const sourced =
      !!result.citations?.length ||
      result.searches?.some((action) => action.urls.length > 0);
    if (route.search) return !!sourced;
    return !sourced && !usage.searchCalls && !result.searches?.length;
  } catch {
    return false;
  }
}

type Verification = {
  models: string[];
  receipt?: Usage & { model: string; search: boolean };
};

export async function validateProvider(
  supplier: Supplier,
  key: string,
  targets: Target[],
): Promise<Verification> {
  const failed = { models: [] };
  try {
    if (supplier === "typesafe")
      return (await modelAccess(supplier, key, jevModel.model)) === "ready"
        ? { models: [jevModel.model] }
        : failed;
    if (supplier === "dataforseo") return { models: await dataForSeo(key) };
    if (supplier === "openai" && !key.startsWith("sk-")) return failed;
    const available = await accessible(supplier, key, targets);
    const target = available[0];
    if (!target) return failed;
    const { model, search, price } = target;
    const route = { supplier, model, search };
    const request = monitoringEndpoint(supplier, model, key);
    const body = verificationBody(supplier, model, search);
    if (!request || !body) return failed;
    const response = await fetch(request.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...request.headers },
      body: JSON.stringify(body),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(search ? 25_000 : 20_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return failed;
    }
    const data: unknown = await response.json();
    if (!object(data) || !nonblank(monitoringId(route, data))) return failed;
    const usage = monitoringUsage(route, price, data);
    if (!usage || !count(usage.costMicros)) return failed;
    const receipt = { ...usage, model, search };
    if (!validVerification(route, data, usage)) return { ...failed, receipt };
    const models = available.map((t) => t.model);
    if (search) models.push("search:" + model);
    return { models, receipt };
  } catch {
    return failed;
  }
}
