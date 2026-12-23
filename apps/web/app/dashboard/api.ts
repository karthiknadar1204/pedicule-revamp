import { readWebConfig } from "@repo/config";
import { currentUser, libraryState, mePath } from "@repo/contracts";
import { setTimeout as delay } from "node:timers/promises";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

async function get(url: URL, cookie: string) {
  const options = {
    method: "GET",
    headers: { cookie },
    cache: "no-store",
    redirect: "error",
  } satisfies RequestInit;
  const response = await fetch(url, options).catch(() => null);
  if (response && response.status !== 503) return response;
  await response?.arrayBuffer().catch(() => undefined);
  await delay(250);
  return fetch(url, { ...options, signal: AbortSignal.timeout(45_000) });
}

export async function request(path: string) {
  const cookie = (await headers()).get("cookie");
  if (!cookie) return null;
  const { API_ORIGIN } = readWebConfig(process.env);
  const response = await get(new URL(path, API_ORIGIN), cookie);
  if (response.status === 401) return null;
  return response;
}

function data(response: Response) {
  if ([400, 403, 404, 409].includes(response.status)) notFound();
  if (!response.ok) throw new Error("Could not load workspace data.");
  return response.json();
}

export async function account() {
  const response = await request(mePath);
  return response ? currentUser.parse(await data(response)) : null;
}

export async function readLibrary(projectPath: string) {
  const response = await request(projectPath + "/library");
  if (!response) redirect("/");
  if (response.status === 409) {
    const error = await response.json();
    if (error.code === "PROFILE_REQUIRED") return null;
    notFound();
  }
  return libraryState.parse(await data(response));
}

export async function read<T>(
  path: string,
  schema: { parse: (data: unknown) => T },
) {
  const response = await request(path);
  if (!response) redirect("/");
  return schema.parse(await data(response));
}
