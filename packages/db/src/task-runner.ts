import {
  connectedRepository,
  type ConnectedRepository,
  crawlPage,
  crawlState,
  supportedFacts,
  type CrawlState,
  type CrawlPage,
  type PageAudit,
  type PageAuditInput,
  type SiteRead,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Database } from "./index";

const taskQueues = {
  summary: "analysis",
  page_audit: "website",
  site_read: "website",
  site_crawl: "website",
  content_launch: "website",
  verification: "website",
} as const;

type SiteInput =
  | { kind: "content_launch"; repository: ConnectedRepository }
  | {
      kind: "site_crawl";
      state: CrawlState;
      previous: CrawlPage[];
      repository?: ConnectedRepository;
    }
  | { kind: "page_audit"; page: PageAuditInput }
  | { kind: "site_read"; url: string }
  | {
      kind: "verification";
      hostname: string;
      method: "dns" | "file";
      value: string;
    };
type SiteResult = SiteRead | { proof: "valid" | "missing" | "unavailable" };

export function taskRunner({ db }: Database) {
  async function leaseDeliveries() {
    const { rows } = await db.execute<{
      taskId: string;
      version: number;
      kind: keyof typeof taskQueues;
    }>(
      sql`select task_id as "taskId", version, kind from pedicule.lease_jobs()`,
    );
    return rows.map(({ taskId, version, kind }) => ({
      taskId,
      version,
      queue: taskQueues[kind],
    }));
  }

  async function trackDelivery(id: string, version: number, sent: boolean) {
    await db.execute(
      sql`select pedicule.track_delivery(${id},${version},${sent})`,
    );
  }

  async function claim(
    id: string,
    queue: (typeof taskQueues)[keyof typeof taskQueues],
  ) {
    const { rows } = await db.execute<{ version: number | null }>(
      sql`select pedicule.claim_job(${id},${queue}) as version`,
    );
    return rows[0]?.version ?? null;
  }

  async function completeSummary(id: string, version: number) {
    const { rows } = await db.execute<{ saved: boolean }>(
      sql`select pedicule.finish_summary(${id},${version},false) as saved`,
    );
    return rows[0]?.saved === true;
  }

  async function siteInput(id: string, version: number) {
    const { rows } = await db.execute<{ input: SiteInput | null }>(
      sql`select pedicule.site_input(${id},${version}) as input`,
    );
    const input = rows[0]?.input;
    if (input?.kind === "site_crawl") {
      input.state = crawlState.parse(input.state);
      input.previous = input.previous.map((page) => crawlPage.parse(page));
    }
    if (
      input?.kind === "content_launch" ||
      (input?.kind === "site_crawl" && input.repository)
    )
      input.repository = connectedRepository.parse(input.repository);
    return input ?? null;
  }

  async function saveCrawl(
    id: string,
    claim: number,
    state: CrawlState,
    saved: number,
    done: boolean,
  ) {
    const { pages, ...config } = state;
    if (done && (!state.initialized || state.pending.length))
      throw new Error("Incomplete crawl");
    const batch = state.initialized
      ? pages.slice(saved).map((raw) => {
          const page = crawlPage.parse(raw);
          page.facts = supportedFacts(page);
          return page;
        })
      : [];
    const { rows } = await db.execute<{ saved: boolean }>(
      sql`select pedicule.advance_crawl(${id},${claim},${JSON.stringify(config)}::jsonb,${JSON.stringify(batch)}::jsonb,${done}) as saved`,
    );
    return rows[0]?.saved === true;
  }

  async function completeLaunch(
    id: string,
    claim: number,
    outcome: "ready" | "revoked" | "changed",
  ) {
    const { rows } = await db.execute<{ saved: boolean }>(
      sql`select pedicule.finish_launch(${id},${claim},${outcome}) as saved`,
    );
    return rows[0]?.saved === true;
  }

  async function completePage(id: string, version: number, audit: PageAudit) {
    const { rows } = await db.execute<{ saved: boolean }>(
      sql`select pedicule.finish_page(${id},${version},${JSON.stringify(audit)}::jsonb) as saved`,
    );
    return rows[0]?.saved === true;
  }

  async function completeSite(
    id: string,
    version: number,
    result: SiteResult | null,
  ) {
    const payload = result === null ? null : JSON.stringify(result);
    const { rows } = await db.execute<{ saved: boolean }>(
      sql`select pedicule.finish_site(${id},${version},${payload}::jsonb) as saved`,
    );
    return rows[0]?.saved === true;
  }

  async function failAttempt(id: string, version: number) {
    await db.execute(
      sql`select pedicule.finish_summary(${id},${version},true)`,
    );
  }

  return {
    leaseDeliveries,
    trackDelivery,
    claim,
    completeSummary,
    siteInput,
    saveCrawl,
    completeSite,
    completePage,
    completeLaunch,
    failAttempt,
  };
}
