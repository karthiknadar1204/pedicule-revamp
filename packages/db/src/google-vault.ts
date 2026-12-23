import type { GoogleRefresh, GoogleTokens } from "@repo/contracts";
import type { googleGrants } from "./google-schema";
import { WorkspaceError } from "./tenant";
import { openSecret, sealSecret } from "./vault";

type Grant = typeof googleGrants.$inferSelect;
export type GrantIdentity = Pick<
  Grant,
  "id" | "workspaceId" | "ownerId" | "subject" | "revision"
>;
export type GrantCredential = GrantIdentity &
  Pick<Grant, "sealed" | "scopes" | "services" | "email"> & {
    expiresAt: Date | string;
  };

function context(grant: GrantIdentity) {
  return Buffer.from(
    JSON.stringify([
      "google",
      grant.workspaceId.toLowerCase(),
      grant.id.toLowerCase(),
      grant.ownerId,
      grant.subject,
      grant.revision,
    ]),
  );
}

export function saveTokens(
  grant: GrantIdentity,
  tokens: GoogleRefresh,
  previous: string | null,
  key: string | undefined,
) {
  const refreshToken = tokens.refreshToken ?? previous;
  if (!refreshToken) throw new WorkspaceError(409, "GOOGLE_RECONNECT");
  return {
    expiresAt: tokens.expiresAt,
    sealed: sealSecret(
      context(grant),
      JSON.stringify({ accessToken: tokens.accessToken, refreshToken }),
      key,
    ),
  };
}

export function credentials(
  grant: GrantCredential,
  key: string | undefined,
): GoogleTokens {
  const { sealed, subject, email, expiresAt, scopes, services } = grant;
  if (!sealed) throw new WorkspaceError(409, "GOOGLE_RECONNECT");
  const {
    accessToken,
    refreshToken,
  }: Pick<GoogleTokens, "accessToken" | "refreshToken"> = JSON.parse(
    openSecret(context(grant), sealed, key),
  );
  return {
    subject,
    email,
    accessToken,
    refreshToken,
    expiresAt: new Date(expiresAt),
    scopes,
    services,
  };
}
