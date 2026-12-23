import type { SiteEvent } from "@repo/contracts";

export declare const sourcesByKind: Record<SiteEvent["kind"], string[]>;
export declare const rangeUrls: Record<string, string>;
export declare function matchesRange(ip: string, cidr: string): boolean;
export declare function cleanPath(path: string): string;
export declare function normalizeLog(
  row: unknown,
  hostname: string,
): SiteEvent | null;

declare const worker: {
  fetch(
    request: Request,
    env: {
      PEDICULE_KEY: string;
      PEDICULE_HOSTNAME: string;
      PEDICULE_ENDPOINT: string;
    },
    ctx: { waitUntil(task: Promise<void>): void },
  ): Promise<Response>;
};
export default worker;
