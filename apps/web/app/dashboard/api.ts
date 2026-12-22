import { readWebConfig } from "@repo/config";
import { currentUser, libraryState, mePath } from "@repo/contracts";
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
