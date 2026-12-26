import type { PageAudit, PageAuditInput } from "@repo/contracts";
import { audit } from "./audit";
import { verify, type Challenge } from "./proof";
import { read } from "./reader";
import { network } from "./network";

export const readWebsite = (url: string) => read(network, url);
export const checkProof = (challenge: Challenge) => verify(network, challenge);

export async function auditPage(input: PageAuditInput): Promise<PageAudit> {
  return audit(network, input);
}
