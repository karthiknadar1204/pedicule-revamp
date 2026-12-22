import { publicClient, websiteUrl, type Network, SiteError } from "./network";

export type Challenge = {
  hostname: string;
  method: "dns" | "file";
  value: string;
};
type Proof = "valid" | "missing" | "unavailable";

export async function verify(
  network: Network,
  challenge: Challenge,
): Promise<Proof> {
  const { hostname, method, value } = challenge;
  if (!value || !/^[a-z0-9.-]+$/.test(hostname)) return "missing";
  try {
    const url = websiteUrl(
      `https://${hostname}/.well-known/pedicule-verification.txt`,
    );
    if (url.hostname !== hostname) return "missing";
    if (method === "dns") {
      const records = await network.dns.resolveTxt("_pedicule." + hostname);
      return records.some((chunks) => chunks.join("") === value)
        ? "valid"
        : "missing";
    }
    const get = publicClient(network, AbortSignal.timeout(7000));
    const { status, body } = await get(url, "proof");
    if (status === 429 || status >= 500) return "unavailable";
    return status === 200 && body.replace(/\r?\n$/, "") === value
      ? "valid"
      : "missing";
  } catch (error) {
    if (error instanceof SiteError && error.message !== "network_error")
      return "missing";
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENODATA" || code === "ENOTFOUND"
      ? "missing"
      : "unavailable";
  }
}
