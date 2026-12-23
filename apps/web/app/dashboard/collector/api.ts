import { siteBatch, type SiteBatch } from "@repo/contracts";

const errors: Record<string, string> = {
  INVALID_INPUT: "Check the sanitized file format and run the converter again.",
  SITE_UNVERIFIED:
    "Verify this domain in Website settings before collecting traffic.",
  SITE_KEY_ACTIVE:
    "This domain already has a key. Reload domains to manage it.",
  SITE_SOURCE_MISMATCH: "Choose a domain with server logs enabled.",
  SITE_EVENT_TIME:
    "Use UTC timestamps within the past 30 days, no more than five minutes ahead.",
  SITE_EVENT_LIMIT: "Daily limit reached. Try again after midnight UTC.",
};

export async function request(
  path: string,
  data?: object,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(20000);
  const response = await fetch(path, {
    method: data ? "POST" : "GET",
    body: JSON.stringify(data),
    headers: data && { "Content-Type": "application/json" },
    redirect: "error",
    cache: "no-store",
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (response.status === 401)
    throw new Error("Sign in again to manage this domain.");
  if ([403, 404].includes(response.status))
    throw new Error("Check your access to this project and domain.");
  const result = await response.json();
  if (!response.ok)
    throw new Error(
      errors[result.code] ??
        "Could not process this request. Check the details and try again.",
    );
  return result;
}

function rows(text: string): unknown[] {
  try {
    const json = JSON.parse(text);
    return Array.isArray(json) ? json : [json];
  } catch {
    try {
      return text
        .split(/\r?\n/)
        .filter((row) => row.trim())
        .map((row) => JSON.parse(row));
    } catch {
      throw new Error("Choose a valid JSON or JSONL file.");
    }
  }
}

export function logBatches(text: string, hostname: string): SiteBatch[] {
  const batches: SiteBatch[] = [];
  const encoder = new TextEncoder();
  let bytes = 0;
  for (const [index, item] of rows(text).entries()) {
    const parsed = siteBatch.safeParse(
      item && typeof item === "object" && "events" in item
        ? item
        : { hostname, collection: "logs", events: [item], gaps: [] },
    );
    if (!parsed.success)
      throw new Error(
        `Invalid record ${index + 1}. Choose the converter output, without raw logs.`,
      );
    const { data } = parsed;
    if (data.hostname !== hostname || data.collection !== "logs")
      throw new Error(`Choose server logs prepared for ${hostname}.`);
    for (const record of [...data.events, ...data.gaps]) {
      if ("confidence" in record && record.confidence === "verified")
        throw new Error(
          "Log imports cannot verify crawler identities. Use the local converter.",
        );
      const length = encoder.encode(JSON.stringify(record)).length + 1;
      let batch = batches.at(-1);
      if (
        !batch ||
        batch.events.length + batch.gaps.length >= 100 ||
        bytes + length > 96 * 1024
      ) {
        batch = { hostname, collection: "logs", events: [], gaps: [] };
        bytes = encoder.encode(JSON.stringify(batch)).length;
        batches.push(batch);
      }
      if (bytes + length > 96 * 1024)
        throw new Error("A log record exceeds 96 KB.");
      if ("kind" in record) batch.events.push(record);
      else batch.gaps.push(record);
      bytes += length;
    }
  }
  if (!batches.length) throw new Error("This file has no events or gaps.");
  return batches;
}
