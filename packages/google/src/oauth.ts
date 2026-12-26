import { createHash } from "node:crypto";
import { searchSetupScopes } from "@repo/contracts";
import type {
  GoogleRefresh,
  GoogleService,
  GoogleTokens,
} from "@repo/contracts";
import {
  CodeChallengeMethod,
  OAuth2Client,
  type Credentials,
} from "google-auth-library";
import { GoogleError, InvalidGoogleToken, request, transport } from "./request";

export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

const scopes: Record<GoogleService, string> = {
  search: "https://www.googleapis.com/auth/webmasters.readonly",
  analytics: "https://www.googleapis.com/auth/analytics.readonly",
};

function nonce(verifier: string) {
  return createHash("sha256")
    .update("nonce:" + verifier)
    .digest("base64url");
}

export async function beginGoogle(
  config: GoogleConfig,
  services: GoogleService[],
  state: string,
  setupAccess?: boolean,
) {
  if (
    !state ||
    !services.length ||
    (setupAccess && !services.includes("search"))
  )
    throw new GoogleError("invalid");
  const client = new OAuth2Client(config);
  const { codeVerifier, codeChallenge } =
    await client.generateCodeVerifierAsync();
  if (!codeChallenge) throw new GoogleError("invalid");
  const url = client.generateAuthUrl({
    access_type: "offline",
    include_granted_scopes: true,
    scope: [
      "openid",
      "email",
      ...new Set(
        services.flatMap((s) =>
          setupAccess && s === "search" ? [...searchSetupScopes] : [scopes[s]],
        ),
      ),
    ],
    prompt: "consent select_account",
    state,
    nonce: nonce(codeVerifier),
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
  });
  return { url, verifier: codeVerifier };
}

function credentials(tokens: Credentials): GoogleRefresh {
  if (
    !tokens.access_token ||
    !tokens.expiry_date ||
    tokens.expiry_date <= Date.now()
  )
    throw new GoogleError("reconnect");
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
    expiresAt: new Date(tokens.expiry_date),
  };
}

export function exchangeGoogle(
  config: GoogleConfig,
  code: string,
  verifier: string,
): Promise<GoogleTokens> {
  return request(async () => {
    const client = new OAuth2Client({
      ...config,
      transporterOptions: transport,
    });
    const { tokens } = await client.getToken({ code, codeVerifier: verifier });
    if (!tokens.id_token || !tokens.scope) throw new GoogleError("invalid");
    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: config.clientId,
    });
    const user = ticket.getPayload();
    if (
      !user?.sub ||
      !user.email ||
      !user.email_verified ||
      user.nonce !== nonce(verifier)
    )
      throw new GoogleError("invalid");
    const granted = tokens.scope.split(/\s+/);
    const services = (Object.keys(scopes) as GoogleService[]).filter(
      (s) =>
        granted.includes(scopes[s]) ||
        (s === "search" && granted.includes(searchSetupScopes[0])),
    );
    if (!services.length) throw new GoogleError("forbidden");
    return {
      ...credentials(tokens),
      subject: user.sub,
      email: user.email,
      scopes: granted,
      services,
    };
  });
}

export function refreshGoogle(
  config: Pick<GoogleConfig, "clientId" | "clientSecret">,
  refreshToken: string,
): Promise<GoogleRefresh> {
  return request(async () => {
    const client = new OAuth2Client({
      ...config,
      transporterOptions: transport,
    });
    client.setCredentials({ refresh_token: refreshToken });
    let replacement: string | null = null;
    client.once("tokens", (issued) => {
      replacement = issued.refresh_token ?? null;
    });
    const { credentials: issued } = await client.refreshAccessToken();
    return { ...credentials(issued), refreshToken: replacement };
  });
}

export async function withGoogleAccess<T>(
  config: Pick<GoogleConfig, "clientId" | "clientSecret">,
  tokens: GoogleRefresh,
  renew: boolean,
  save: (updated: GoogleRefresh) => Promise<boolean | void>,
  run: (accessToken: string) => Promise<T>,
): Promise<T> {
  if (!tokens.refreshToken) throw new GoogleError("reconnect");
  if (!renew && tokens.expiresAt.getTime() > Date.now() + 60_000) {
    try {
      return await run(tokens.accessToken);
    } catch (error) {
      if (!(error instanceof GoogleError && error.kind === "reconnect"))
        throw error;
    }
  }
  const updated = await refreshGoogle(config, tokens.refreshToken);
  if ((await save(updated)) === false) throw new GoogleError("retry");
  return run(updated.accessToken);
}

export async function revokeGoogle(refreshToken: string): Promise<void> {
  try {
    await request(() =>
      new OAuth2Client({
        transporterOptions: { ...transport, timeout: 5000 },
      }).revokeToken(refreshToken),
    );
  } catch (error) {
    if (!(error instanceof InvalidGoogleToken)) throw error;
  }
}
