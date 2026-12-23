import { expect, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { URL } from "node:url";
import { baseURL } from "./api.js";

type Call = (
  name: string,
  args: object,
) => Promise<{ isError: boolean; data: unknown }>;

export async function withBriefAgent(
  page: Page,
  workspaceId: string,
  projectId: string,
  scopes: ["read"] | ["read", "drafts"],
  run: (call: Call) => Promise<void>,
) {
  const api = page.request;
  const redirect = "http://127.0.0.1:42715/callback";
  const resource = baseURL + "/api/mcp";
  const registered = await api.post("/api/oauth/register", {
    data: { client_name: "Brief client", redirect_uris: [redirect] },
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
      scope: scopes.join(" "),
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
      scopes,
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
  const send = (name: string, args: object) =>
    api.post(resource, {
      headers: {
        Authorization: "Bearer " + access_token,
        Accept: "application/json, text/event-stream",
      },
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
    });
  try {
    await run(async (name, args) => {
      const response = await send(name, args);
      await expect(response).toBeOK();
      const { result } = await response.json();
      return {
        isError: result.isError,
        data: JSON.parse(result.content[0].text),
      };
    });
  } finally {
    await expect(
      await api.post("/api/oauth/revoke", { form: { token: refresh_token } }),
    ).toBeOK();
  }
  expect((await send("get_writing_task", {})).status()).toBe(401);
}

export function verifyBriefExport(
  page: Page,
  workspaceId: string,
  projectId: string,
  id: string,
  expected: unknown,
) {
  return withBriefAgent(
    page,
    workspaceId,
    projectId,
    ["read"],
    async (call) => {
      expect(await call("get_content_brief", { id })).toEqual({
        isError: false,
        data: expected,
      });
      expect(await call("submit_article_draft", {})).toEqual({
        isError: true,
        data: { code: "INSUFFICIENT_SCOPE" },
      });
    },
  );
}
