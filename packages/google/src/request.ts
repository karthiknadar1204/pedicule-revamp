import type { GoogleFailure } from "@repo/contracts";
import { gaxios, OAuth2Client } from "google-auth-library";

export class GoogleError extends Error {
  constructor(readonly kind: GoogleFailure) {
    super("Google request failed (" + kind + ")");
  }
}

export class InvalidGoogleToken extends GoogleError {
  constructor() {
    super("reconnect");
  }
}

export const transport = {
  timeout: 15_000,
  retry: false,
  redirect: "error",
} as const;

export function authorized(accessToken: string) {
  const auth = new OAuth2Client({ transporterOptions: transport });
  auth.setCredentials({ access_token: accessToken });
  return { auth, ...transport };
}

export function failure(status: number, code: string): GoogleFailure {
  if (code === "invalid_client") return "invalid";
  if (status === 401 || ["invalid_grant", "invalid_token"].includes(code))
    return "reconnect";
  if (
    status === 429 ||
    /quota|rateLimit|dailyLimit|RESOURCE_EXHAUSTED/i.test(code)
  )
    return "quota";
  if (status === 403 || status === 404 || code === "access_denied")
    return "forbidden";
  if (status >= 500 || status === 0 || status === 408) return "retry";
  return "invalid";
}

export function googleFailure(status: number, code: string) {
  if (status === 400 && code === "invalid_token")
    return new InvalidGoogleToken();
  return new GoogleError(failure(status, code));
}

export async function request<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof GoogleError) throw error;
    if (!(error instanceof gaxios.GaxiosError))
      throw new GoogleError("invalid");
    const response = error.response;
    const reason = response?.data?.error;
    const code =
      typeof reason === "string"
        ? reason
        : (reason?.errors?.[0]?.reason ?? reason?.status ?? "");
    throw googleFailure(response?.status ?? 0, code);
  }
}
