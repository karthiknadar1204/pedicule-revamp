import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { WorkspaceError } from "./tenant";

function vault(value: string | undefined) {
  const bytes = Buffer.from(value ?? "", "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== value)
    throw new WorkspaceError(409, "VAULT_UNAVAILABLE");
  return bytes;
}

export function sealSecret(
  context: Buffer,
  value: string,
  vaultKey: string | undefined,
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", vault(vaultKey), iv);
  cipher.setAAD(context);
  const bytes = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString("base64");
}

export function openSecret(
  context: Buffer,
  sealed: string,
  vaultKey: string | undefined,
) {
  const data = Buffer.from(sealed, "base64");
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      vault(vaultKey),
      data.subarray(0, 12),
    );
    decipher.setAAD(context);
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new WorkspaceError(409, "VAULT_UNAVAILABLE");
  }
}
