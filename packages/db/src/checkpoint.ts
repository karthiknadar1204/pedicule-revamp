import { setTimeout as delay } from "node:timers/promises";

const transient = new Set([
  "40001",
  "40P01",
  "55P03",
  "57P01",
  "57P02",
  "57P03",
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
]);

export function temporaryDatabaseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = "code" in error ? String(error.code) : "";
  if (code.startsWith("08") || transient.has(code)) return true;
  if (
    /^(Connection terminated|Client has encountered a connection error|Query read timeout|timeout exceeded when trying to connect|Connection terminated due to connection timeout)/i.test(
      error.message,
    )
  )
    return true;
  return temporaryDatabaseError(error.cause);
}

export async function saveReceipt<T>(save: () => PromiseLike<T>) {
  for (const backoff of [250, 1000]) {
    try {
      return await save();
    } catch (error) {
      if (!temporaryDatabaseError(error)) throw error;
      await delay(backoff);
    }
  }
  return await save();
}
