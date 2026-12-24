import { resourceId } from "@repo/contracts";
import {
  type Database,
  editorialRunner,
  intelligenceRunner,
  researchRunner,
  writingRunner,
} from "@repo/db";
import { Inngest, NonRetriableError } from "inngest";
import { serve } from "inngest/bun";
import { z } from "zod/mini";
import { processDiscovery } from "./discover";
import { processEditorial } from "./editorial";
import { processResearch } from "./brief-research";
import { resolveIntelligence } from "./intelligence";
import { processWriting } from "./writing";

type Environment = Record<string, string | undefined>;
type Config = { CHECK_VAULT_KEY?: string; DISPATCH_INTERVAL_MS: number };

const payload = z.strictObject({ id: resourceId });

function jobId(data: unknown) {
  const result = payload.safeParse(data);
  if (!result.success) throw new NonRetriableError("Invalid content event");
  return result.data.id;
}

async function execute<T>(operation: Promise<T>) {
  try {
    return await operation;
  } catch {
    throw new Error("Content job interrupted");
  }
}

function contentFunctions(
  client: Inngest,
  database: Database,
  key: string | undefined,
) {
  const analyst = key ? intelligenceRunner(database, key) : null;
  const writer = key ? writingRunner(database, key) : null;
  const intelligence = analyst ? resolveIntelligence(analyst) : undefined;
  const research = researchRunner(database);
  const editorial = editorialRunner(database);
  const sources: { name: string; due: () => Promise<string[]> }[] = [];

  function options(id: string, runner: { due: () => Promise<string[]> }) {
    const name = "pedicule/" + id + ".requested";
    sources.push({ name, due: runner.due });
    return {
      id,
      triggers: [{ event: name }],
      concurrency: 1,
      singleton: { key: "event.data.id", mode: "skip" as const },
      retries: 2 as const,
    };
  }

  const functions = [
    client.createFunction(
      options("brief-research", research),
      async ({ event, step }) => {
        const id = jobId(event.data);
        await step.run("research-and-plan", () =>
          execute(processResearch(research, id, intelligence)),
        );
      },
    ),
    client.createFunction(
      options("article-editorial", editorial),
      async ({ event, step }) => {
        const id = jobId(event.data);
        await step.run("verify-and-repair", () =>
          execute(processEditorial(editorial, id, intelligence)),
        );
      },
    ),
  ];
  if (analyst)
    functions.push(
      client.createFunction(
        options("site-discovery", analyst),
        async ({ event, step }) => {
          const id = jobId(event.data);
          const lease = await step.run("profile", () =>
            execute(processDiscovery(analyst, id, null)),
          );
          if (!lease) return;
          await step.run("evaluate-topics", () =>
            execute(processDiscovery(analyst, id, lease)),
          );
        },
      ),
    );
  if (writer)
    functions.push(
      client.createFunction(
        options("article-writing", writer),
        async ({ event, step }) => {
          const id = jobId(event.data);
          const advance = () => execute(processWriting(writer, id));
          let state = await step.run("submit-or-resume", advance);
          for (let poll = 0; state === "pending" && poll < 120; poll++) {
            await step.sleep("wait-for-batch", "31s");
            state = await step.run("collect-batch", advance);
          }
        },
      ),
    );

  async function dispatch() {
    const tasks = await Promise.allSettled(sources.map((s) => s.due()));
    const window = Math.floor(Date.now() / 10_000);
    const events = sources.flatMap(({ name }, i) => {
      const result = tasks[i]!;
      if (result.status === "rejected") {
        console.warn(JSON.stringify({ event: "content_scan_failed", name }));
        return [];
      }
      return result.value.map((id) => ({
        name,
        id: name + "-" + id + "-" + window,
        data: { id },
      }));
    });
    if (events.length) await client.send(events);
  }
  return { functions, dispatch };
}

export function contentWorkflowServer(
  database: Database,
  vaultKey: string | undefined,
  env: Environment,
) {
  const isDev = env.INNGEST_DEV === "1";
  if (!isDev && !env.INNGEST_SIGNING_KEY && !env.INNGEST_EVENT_KEY) {
    console.warn(JSON.stringify({ event: "content_workflows_disabled" }));
    return null;
  }
  if (!isDev && !(env.INNGEST_SIGNING_KEY && env.INNGEST_EVENT_KEY))
    throw new Error("Configure Inngest signing and event keys together");
  const port = Number(env.INNGEST_WORKER_PORT ?? 8292);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid INNGEST_WORKER_PORT");
  const client = new Inngest({
    id: "pedicule-worker",
    isDev,
    baseUrl: env.INNGEST_BASE_URL,
    signingKey: env.INNGEST_SIGNING_KEY,
    eventKey: env.INNGEST_EVENT_KEY,
  });
  const { functions, dispatch } = contentFunctions(client, database, vaultKey);
  const handle = serve({ client, functions });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch(req, server) {
      if (
        new URL(req.url).pathname !== "/api/inngest" ||
        req.headers.has("origin")
      )
        return new Response(null, { status: 404 });
      server.timeout(req, 0);
      return handle(req);
    },
  });
  return { server, dispatch };
}

export function startContentWorkflows(
  database: Database,
  config: Config,
  env: Environment,
) {
  const app = contentWorkflowServer(database, config.CHECK_VAULT_KEY, env);
  if (!app) return null;
  const { server, dispatch } = app;
  let pending: Promise<void> | undefined;
  function reconcile() {
    pending ??= dispatch()
      .catch(() => {
        console.warn(JSON.stringify({ event: "content_dispatch_failed" }));
      })
      .finally(() => {
        pending = undefined;
      });
  }
  const timer = setInterval(reconcile, config.DISPATCH_INTERVAL_MS);
  reconcile();
  return {
    async close() {
      clearInterval(timer);
      await Promise.all([server.stop(), pending]);
    },
  };
}
