import { randomUUID } from "node:crypto";
import { publicationEvent } from "./events";
import { type Inngest, NonRetriableError } from "inngest";
import { type NativePageReport } from "@repo/contracts";
import {
  requestFingerprints,
  nextPageBuild,
  publicationStore,
  WorkspaceError,
  type Database,
  type PageJob,
} from "@repo/db";
import {
  appCredentials,
  GithubError,
  publishRepository,
  repositoryArchive,
  repositorySource,
  safeSourceText,
} from "@repo/github";
import {
  designer,
  inspectSite,
  propose,
  requestDesign,
  type Usage,
  type Feedback,
  type Proposal,
} from "./design";
import { PreviewError, sandbox, sandboxProvider } from "./sandbox";
import { renderPage, reviewPage, type Render } from "./validate";

type App = NonNullable<ReturnType<typeof appCredentials>>;
type Store = ReturnType<typeof publicationStore>;
function usage(report: Record<string, unknown>): Usage {
  return {
    calls: (report.calls as Usage["calls"]) ?? [],
    spentMicros: Number(report.spentMicros ?? 0),
    spentUnits: Number(report.spentUnits ?? 0),
    usage: (report.usage as Usage["usage"]) ?? { input: 0, output: 0 },
    generatedAt: new Date().toISOString(),
  };
}
function problem(e: unknown) {
  return e instanceof GithubError ||
    e instanceof PreviewError ||
    e instanceof WorkspaceError
    ? e.code
    : "DESIGN_FAILED";
}
function correction(error: unknown, proposal: Proposal | undefined) {
  const code = problem(error);
  const detail = error instanceof PreviewError ? error.diagnostics : "";
  const message =
    code === "BUILD_FAILED"
      ? detail
          .split("\n")
          .filter((line) =>
            /error TS[0-9]+:|type error:|failed to compile|module not found|cannot find|syntax error|\.tsx?:\d+|cannot resolve/i.test(
              line,
            ),
          )
          .join("\n")
          .slice(0, 750)
      : detail;
  return {
    code,
    message: safeSourceText(message) ? message : "",
    prior: proposal ?? null,
  };
}
async function publish(app: App, store: Store, job: PageJob, page: Proposal) {
  if (!job.publish || job.kind !== "pull_request")
    throw new WorkspaceError(409, "REVIEW_REQUIRED");
  const repo = job.repository;
  const guard = (report: NativePageReport) =>
    store.checkpoint(job, { status: "publishing", report });
  let base;
  if (Object.keys(page.setup).length) {
    await guard({ stage: "Opening the site setup pull request" });
    base = await publishRepository(
      app,
      repo,
      {
        files: page.setup,
        title: "Add native article templates at " + page.index,
      },
      () => guard({}),
    );
  }
  await guard({
    stage: "Opening the content pull request",
    ...(base ? { setupPr: base.url } : {}),
  });
  const result = await publishRepository(
    app,
    repo,
    {
      files: page.files,
      title: job.draft.article.title,
      ...(base ? { base } : {}),
    },
    () => guard({}),
  );
  await store.checkpoint(job, {
    status: "opened",
    report: { stage: "Pull request open", pr: result.url },
  });
}

type Progress = {
  round: number;
  feedback: Feedback | null;
  calls: Record<string, string | null>;
  pending?: { requestId: string; attempt: number };
  proposal?: Proposal;
  render?: Render;
};

function saved(job: PageJob): Progress {
  return job.progress
    ? JSON.parse(job.progress)
    : { round: 0, feedback: null, calls: {} };
}

function phase(job: PageJob, state: Progress) {
  if (job.artifact) return "publish";
  if (state.render) return "review";
  if (state.proposal) return "build";
  return "prepare";
}

function billableDesign(
  store: Store,
  job: PageJob,
  state: Progress,
  role: "design" | "visual",
) {
  const meter = usage(job.report);
  return designer(async (body) => {
    const { current: fingerprint, legacy } = requestFingerprints("", body);
    for (const key of [fingerprint, legacy]) {
      if (Object.hasOwn(state.calls, key)) return state.calls[key]!;
    }
    if (state.pending) throw new PreviewError("REQUEST_UNCERTAIN");
    const routes = job.modelRoutes?.[role];
    if (!routes?.length) throw new PreviewError("CONNECTION_UNAVAILABLE");
    const requestId = randomUUID();
    state.pending = { requestId, attempt: job.attempts };
    await store.saveProgress(job, JSON.stringify(state));
    let result: string | null;
    try {
      result = await requestDesign(
        routes,
        (pin) => store.key(job, pin),
        requestId,
        body,
        meter,
      );
    } catch (error) {
      if (error instanceof PreviewError && error.code === "RATE_LIMITED") {
        delete state.pending;
        await store.saveProgress(job, JSON.stringify(state));
      }
      if (error instanceof WorkspaceError || error instanceof PreviewError)
        throw error;
      throw new PreviewError("REQUEST_UNCERTAIN");
    }
    state.calls[fingerprint] = result;
    delete state.pending;
    await store.checkpoint(job, {
      status: "building",
      report: meter,
      progress: JSON.stringify(state),
    });
    return result;
  });
}

async function compile(
  app: App,
  job: PageJob,
  proposal: Proposal,
  round: number,
  attempt: number,
) {
  const archive = await repositoryArchive(app, job.repository);
  const box = await sandbox(
    job.repository,
    archive,
    [job.id, job.attempts, round, attempt].join("-"),
  );
  try {
    const { setup, files, path, reference, index } = proposal;
    if (Object.keys(setup).length) await box.compile(setup);
    await box.build(path === reference && !index ? {} : { ...setup, ...files });
    return await renderPage(box, job, proposal);
  } finally {
    await box.cleanup();
  }
}

type Services = { database: Database; vault: string; app: App };
type Scope = NonNullable<Awaited<ReturnType<typeof nextPageBuild>>>;
function scoped(
  { database, vault }: Services,
  { w, p, actor, revision }: Scope,
) {
  const owner = { id: actor };
  return {
    store: publicationStore(database, owner, w, p, revision, vault),
  };
}

async function claim(services: Services) {
  const scope = await nextPageBuild(services.database);
  if (!scope) return null;
  const { store } = scoped(services, scope);
  const job = await store.claim();
  if (!job) return null;
  const state = saved(job);
  return {
    ...scope,
    id: job.id,
    lease: job.lease,
    stage: phase(job, state),
    round: state.round,
  };
}
type Ticket = NonNullable<Awaited<ReturnType<typeof claim>>>;
type Stage = Pick<Ticket, "stage" | "round">;

async function advance(
  services: Services,
  ticket: Ticket,
  expected: Stage,
  attempt: number,
): Promise<Stage | null> {
  const { app } = services;
  const { store } = scoped(services, ticket);
  const job = await store.resume(ticket);
  if (!job) return null;
  const state = saved(job);
  const stage = phase(job, state);
  const { round } = state;
  if (stage !== expected.stage || round !== expected.round)
    return { stage, round };
  const save = (report: NativePageReport) =>
    store.checkpoint(job, {
      status: "building",
      report,
      progress: JSON.stringify(state),
    });
  try {
    if (state.pending?.attempt === job.attempts) return null;
    if (state.pending) throw new PreviewError("REQUEST_UNCERTAIN");
    if (job.attempts > 3) throw new PreviewError("INTERRUPTED");
    if (job.artifact) {
      if (job.kind === "preview")
        await store.checkpoint(job, {
          status: "preview",
          report: { stage: "Page verified" },
        });
      else {
        const pin = job.modelRoutes?.design?.[0];
        if (!pin) throw new PreviewError("CONNECTION_UNAVAILABLE");
        await store.key(job, pin);
        await publish(app, store, job, JSON.parse(job.artifact));
      }
      return null;
    }
    const ask = billableDesign(
      store,
      job,
      state,
      stage === "review" ? "visual" : "design",
    );
    if (!state.proposal) {
      await save({
        stage: round
          ? "Correcting the page · " + round + " of 2"
          : "Reading the website and its design system",
      });
      const source = await repositorySource(app, job.repository);
      try {
        const context = await inspectSite(job, source, ask);
        await save({ stage: "Preparing native page changes" });
        state.proposal = await propose(
          job,
          source,
          context,
          ask,
          state.feedback,
        );
      } finally {
        await source.close();
      }
      const { summary, design, path, setup, files } = state.proposal;
      state.feedback = null;
      await save({
        stage: "Page changes prepared",
        summary,
        design,
        path,
        files: [...new Set([...Object.keys(setup), ...Object.keys(files)])],
      });
      return { stage: "build", round };
    }
    if (!state.render) {
      await save({
        stage: "Building the site in isolation",
        sandbox: sandboxProvider(),
      });
      state.render = await compile(app, job, state.proposal, round, attempt);
      await save({ stage: "Desktop and mobile previews captured" });
      return { stage: "review", round };
    }
    const { desktop, mobile, checks } = await reviewPage(
      job,
      state.proposal,
      state.render,
      ask,
    );
    const preview = job.kind === "preview";
    await store.checkpoint(job, {
      status: preview ? "preview" : "publishing",
      report: { checks, stage: "Page verified" },
      desktop,
      mobile,
      artifact: JSON.stringify(state.proposal),
    });
    return preview ? null : { stage: "publish", round };
  } catch (error) {
    const feedback = correction(error, state.proposal);
    const { code, message } = feedback;
    if (
      error instanceof WorkspaceError &&
      ["STALE_DRAFT", "QUEUE_CHANGED", "REVIEW_REQUIRED", "FORBIDDEN"].includes(
        code,
      )
    )
      return null;
    const transient =
      ["GITHUB_UNAVAILABLE", "SANDBOX_UNAVAILABLE", "RATE_LIMITED"].includes(
        code,
      ) ||
      (code === "BUILD_FAILED" && !message);
    if (transient && attempt < 2) throw error;
    if (
      !job.artifact &&
      !state.pending &&
      !transient &&
      round < 2 &&
      (error instanceof PreviewError || error instanceof GithubError) &&
      [
        "GITHUB_UNSAFE",
        "INVALID_PATH",
        "UNSAFE_EDIT",
        "MISSING_PASSAGE",
        "VISUAL_REVIEW",
        "BUILD_FAILED",
        "DESIGN_FAILED",
      ].includes(code)
    ) {
      delete state.render;
      delete state.proposal;
      state.feedback = feedback;
      state.round++;
      await save({
        stage: "Reviewing corrections",
        ...(code === "VISUAL_REVIEW" && message
          ? { checks: message.split("\n") }
          : {}),
      });
      return { stage: "prepare", round: state.round };
    }
    if (
      !(
        error instanceof PreviewError ||
        error instanceof GithubError ||
        error instanceof WorkspaceError
      ) &&
      attempt < 2
    )
      throw error;
    await store.checkpoint(job, {
      status: "failed",
      report: { error: code, stage: "Build stopped" },
    });
    throw new NonRetriableError(code);
  }
}

function interrupted() {
  return new Error("Publication step interrupted");
}

export function publicationFunction(client: Inngest, services: Services) {
  return client.createFunction(
    {
      id: "native-publication",
      triggers: [{ event: publicationEvent }, { cron: "* * * * *" }],
      concurrency: 1,
      retries: 2,
    },
    async ({ step, attempt }) => {
      const ticket = await step.run("claim", async () => {
        try {
          return await claim(services);
        } catch {
          throw new Error("Failed to claim publication");
        }
      });
      if (!ticket) return;
      let next: Stage | null = ticket;
      while (next) {
        const current: Stage = next;
        next = await step.run(current.stage + "-" + current.round, async () => {
          try {
            return await advance(services, ticket, current, attempt);
          } catch (error) {
            if (error instanceof NonRetriableError) throw error;
            if (
              error instanceof WorkspaceError &&
              [
                "STALE_DRAFT",
                "QUEUE_CHANGED",
                "REVIEW_REQUIRED",
                "FORBIDDEN",
              ].includes(error.code)
            )
              return null;
            throw interrupted();
          }
        });
      }
    },
  );
}
