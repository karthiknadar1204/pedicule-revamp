import { contentWorkflows } from "./content-workflows";
import { researchWorkflows } from "./research-workflows";
import { keywordWorkflows } from "./keyword-workflows";
import { repositoryReader } from "./repository-inspection";
import { setupWorkflows } from "./setup-workflows";
import {
  inventoryWorkflows,
  websiteReader,
  type InventoryControl,
} from "./inventory-workflows";
import { Inngest, NonRetriableError } from "inngest";
import { serve } from "inngest/bun";
import {
  workflowEvent,
  workflowStage,
  type WorkflowEvent,
  type WorkflowHistory,
} from "@repo/contracts";
import {
  dueWorkflows,
  workflowRunner,
  observeWorkflows,
  workflowRevision,
  type Database,
  type WorkflowProvider,
} from "@repo/db";

type Environment = Record<string, string | undefined>;
type Health = WorkflowHistory["service"];
export type WorkflowControl = {
  keywords?: (projectId: string, receiptId?: string) => Promise<void>;
  native?: (projectId: string) => Promise<void>;
  capture?: (id: string, index: number) => Promise<string | null>;
  article?: (projectId: string) => Promise<void>;
  content?: (projectId: string) => Promise<void>;
  research?: (projectId: string) => Promise<void>;
  setup?: (projectId: string) => Promise<void>;
  inventory?: InventoryControl & { health: () => Promise<Health> };
  health: () => Promise<Health>;
  dispatch: (id?: string) => Promise<void>;
  cancel: (id: string) => Promise<void>;
};
const requested = "pedicule/workflow.requested";
const cancelled = "pedicule/workflow.cancelled";
const pulse = "pedicule/workflow.health";
function message(event: WorkflowEvent) {
  return {
    name: requested,
    id: event.id + "-" + event.generation,
    data: event,
  };
}
function local(url: URL) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}
function configuration(env: Environment) {
  const {
    INNGEST_EVENT_KEY: eventKey,
    INNGEST_SIGNING_KEY: signingKey,
    INNGEST_BASE_URL: baseUrl,
  } = env;
  const isDev = env.INNGEST_DEV === "1";
  if (!isDev && !eventKey && !signingKey && !baseUrl) return "disabled";
  if (!isDev && (!eventKey || !signingKey)) return "misconfigured";
  if (isDev && (eventKey || signingKey)) return "misconfigured";
  if (baseUrl) {
    const url = URL.parse(baseUrl);
    if (!url || url.username || url.password || url.hash || url.search)
      return "misconfigured";
    if (
      isDev
        ? !local(url) || !["http:", "https:"].includes(url.protocol)
        : url.protocol !== "https:"
    )
      return "misconfigured";
  }
  return { eventKey, signingKey, isDev, baseUrl };
}

export function createWorkflows(
  database: Database,
  vault: string | undefined,
  env: Environment,
  provider: WorkflowProvider,
) {
  const config = configuration(env);
  const revision = env.BUILD_REVISION;
  if (typeof config === "string" || !revision) {
    const state: Health = typeof config === "string" ? config : "misconfigured";
    const disabled: WorkflowControl = {
      health: async () => state,
      dispatch: async () => {
        throw new Error("Inngest unavailable");
      },
      cancel: async () => {},
    };
    return {
      ...disabled,
      handle: async (_req: Request) => new Response(null, { status: 503 }),
    };
  }
  const client = new Inngest({ id: "pedicule-workflows", ...config });
  const runner = workflowRunner(database, vault, provider);

  async function dispatch(id?: string) {
    const events = await dueWorkflows(database, id);
    if (events.length) await client.send(events.map(message));
  }
  const worker = client.createFunction(
    {
      id: "project-workflow",
      triggers: [{ event: requested }],
      concurrency: { limit: 1, key: "event.data.resource" },
      cancelOn: [{ event: cancelled, if: "async.data.id == event.data.id" }],
      retries: 4,
      checkpointing: { bufferedSteps: 1, maxRuntime: "5s" },
    },
    async ({ event, step, runId }) => {
      const parsed = workflowEvent.safeParse(event.data);
      if (!parsed.success)
        throw new NonRetriableError("Invalid workflow event");
      const operation = parsed.data;
      for (const stage of workflowStage.options) {
        const next = await step.run(stage, async () => {
          try {
            return await runner.run(operation, runId, stage);
          } catch {
            throw new Error("Workflow step interrupted");
          }
        });
        if (next) {
          await step.sleepUntil(
            "wait-for-provider",
            new Date(Date.parse(next.at) + 1000),
          );
          await step.sendEvent("resume", message(next.event));
          break;
        }
      }
    },
  );
  const recover = client.createFunction(
    {
      id: "workflow-recovery",
      triggers: [{ cron: "* * * * *" }, { event: pulse }],
      retries: 2,
    },
    async ({ step, event }) => {
      await step.run("heartbeat", () => observeWorkflows(database, revision));
      if (event.name === pulse || !vault) return;
      const due = await step.run("due", () => dueWorkflows(database));
      if (due.length) await step.sendEvent("dispatch", due.map(message));
    },
  );
  const inventory = inventoryWorkflows(client, database, vault, {
    ...websiteReader,
    repository: repositoryReader(env),
  });
  const keywords = keywordWorkflows(client, database, vault);
  const content = contentWorkflows(client, database, vault, env);
  const research = researchWorkflows(client, database, vault, env);
  const setup = setupWorkflows(client, database, vault, env, inventory.control);
  const handler = serve({
    client,
    functions: [
      worker,
      recover,
      inventory.worker,
      inventory.maintain,
      setup.runner,
      setup.recover,
      keywords.worker,
      keywords.recover,
      research.worker,
      research.recover,
      content.article,
      content.native,
      content.worker,
      content.recover,
    ],
  });
  let lastPulse = 0;
  const health = async (): Promise<Health> => {
    const active = await workflowRevision(database, revision);
    if (config.isDev) {
      const url = new URL("/health", config.baseUrl ?? "http://127.0.0.1:8288");
      const res = await fetch(url, {
        signal: AbortSignal.timeout(1500),
        redirect: "error",
      }).catch(() => null);
      await res?.body?.cancel();
      if (!res?.ok) return "offline";
    }
    if (active === revision) return "ready";
    if (Date.now() - lastPulse > 15000) {
      lastPulse = Date.now();
      void client
        .send({ name: pulse, data: {} })
        .catch(() =>
          console.warn(JSON.stringify({ event: "workflow_heartbeat_failed" })),
        );
    }
    return active ? "outdated" : "offline";
  };
  return {
    health: vault ? health : async (): Promise<Health> => "misconfigured",
    inventory: { ...inventory.control, health },
    setup: setup.dispatch,
    keywords: keywords.dispatch,
    research: research.dispatch,
    article: content.dispatchArticle,
    native: content.dispatchNative,
    capture: content.capture,
    content: content.dispatch,
    dispatch,
    async cancel(id: string) {
      await client.send({ name: cancelled, id: "cancel-" + id, data: { id } });
    },
    async handle(req: Request) {
      const url = new URL(req.url);
      if (
        (config.isDev && !local(url)) ||
        req.headers.has("origin") ||
        url.pathname !== "/api/inngest"
      )
        return new Response(null, { status: 404 });
      return handler(req);
    },
  };
}
