import { readWebConfig } from "@repo/config";
import { currentUser, mePath } from "@repo/contracts";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

async function request(path: string) {
  const cookie = (await headers()).get("cookie");
  if (!cookie) return null;
  const { API_ORIGIN } = readWebConfig(process.env);
  const response = await fetch(new URL(path, API_ORIGIN), {
    headers: { cookie },
    cache: "no-store",
    redirect: "error",
  });
  if (response.status === 401) return null;
  if (response.status === 403 || response.status === 404) notFound();
  if (!response.ok) throw new Error("Could not load workspace data.");
  return response.json();
}

export async function account() {
  const data = await request(mePath);
  return data ? currentUser.parse(data) : null;
}

export async function read<T>(
  path: string,
  schema: { parse: (data: unknown) => T },
) {
  const data = await request(path);
  if (!data) redirect("/");
  return schema.parse(data);
}
