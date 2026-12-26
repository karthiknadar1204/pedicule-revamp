import { normalizeWebsite } from "@repo/contracts";
import { publicClient, type Network } from "./network";
import { redirect, redirectCodes } from "./document";

function date(raw: unknown) {
  if (typeof raw !== "string") return null;
  const value = Date.parse(raw);
  if (!Number.isFinite(value) || value > Date.now()) return null;
  const day = new Date(value).toISOString().slice(0, 10);
  if (raw.length === 10 && raw !== day) return null;
  return day;
}

async function registration(net: Network, host: string) {
  const get = publicClient(net, AbortSignal.timeout(8000));
  const parts = host.replace(/^www\./, "").split(".");
  while (parts.length >= 2) {
    const domain = parts.join(".");
    let url = new URL("https://rdap.org/domain/" + domain);
    try {
      for (let hop = 0; ; hop++) {
        const { status, headers, body } = await get(url, "registry");
        if (redirectCodes.includes(status)) {
          url = redirect(url, headers, hop);
          continue;
        }
        if (status !== 200) break;
        const info: {
          ldhName?: string;
          events?: { eventAction?: string; eventDate?: string }[];
        } = JSON.parse(body);
        if (info.ldhName && info.ldhName.toLowerCase() !== domain) break;
        const day = date(
          info.events?.find((e) => e.eventAction === "registration")?.eventDate,
        );
        if (day) return day;
        break;
      }
    } catch {
      return null;
    }
    parts.shift();
  }
  return null;
}

async function archive(net: Network, site: URL) {
  const target = new URL("https://web.archive.org/cdx/search/cdx");
  target.search = new URLSearchParams({
    url: site.hostname + site.pathname.replace(/\/$/, ""),
    fl: "timestamp",
    filter: "statuscode:200",
    limit: "1",
  }).toString();
  const get = publicClient(net, AbortSignal.timeout(20_000));
  try {
    const { body, status } = await get(target, "archive");
    const stamp = body.trim().match(/^(\d{4})(\d{2})(\d{2})/);
    return status === 200 && stamp ? date(stamp.slice(1).join("-")) : null;
  } catch {
    return null;
  }
}

export async function ageEvidence(net: Network, url: string) {
  const site = normalizeWebsite(url);
  if (!site) return { registeredAt: null, archivedAt: null };
  const [registeredAt, archivedAt] = await Promise.all([
    registration(net, site.hostname),
    archive(net, site),
  ]);
  return { registeredAt, archivedAt };
}
