import { expect, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { URL } from "node:url";
import { baseURL } from "./api.js";

export async function verifyBriefExport(
  page: Page,
  workspaceId: string,
  projectId: string,
  id: string,
  expected: unknown,
) {
  const api = page.request;
  const redirect = "http://127.0.0.1:42715/callback";
  const resource = baseURL + "/api/mcp";
  const registered = await api.post("/api/oauth/register", {
    data: { client_name: "Brief reader", redirect_uris: [redirect] },
  });
  await expect(registered).toBeOK();
  const { client_id } = await registered.json();
  const verifier = randomBytes(32).toString("base64url");
  const authorize = await api.get("/api/oauth/authorize", {
    maxRedirects: 0,
    params: {
      client_id,
      resource,
      redirect_uri: redirect,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      scope: "read",
    },
  });
  expect(authorize.status()).toBe(302);
  const consent = await api.post("/api/v1/agents/consent", {
    headers: { Origin: baseURL },
    data: {
      request: new URL(authorize.headers().location!, baseURL).searchParams.get(
        "request",
      ),
      allow: true,
      workspaceId,
      projectId,
      scopes: ["read"],
    },
  });
  await expect(consent).toBeOK();
  const callback = new URL((await consent.json()).redirect);
  const issued = await api.post("/api/oauth/token", {
    form: {
      grant_type: "authorization_code",
      client_id,
      resource,
      redirect_uri: redirect,
      code: callback.searchParams.get("code")!,
      code_verifier: verifier,
    },
  });
  await expect(issued).toBeOK();
  const { access_token, refresh_token } = await issued.json();
  const call = () =>
    api.post(resource, {
      headers: {
        Authorization: "Bearer " + access_token,
        Accept: "application/json, text/event-stream",
      },
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "get_content_brief", arguments: { id } },
      },
    });
  try {
    const response = await call();
    await expect(response).toBeOK();
    const { result } = await response.json();
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content[0].text)).toEqual(expected);
  } finally {
    await expect(
      await api.post("/api/oauth/revoke", { form: { token: refresh_token } }),
    ).toBeOK();
  }
  expect((await call()).status()).toBe(401);
}
