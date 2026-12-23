import { type NativePageReport } from "@repo/contracts";
import {
  nextPageBuild,
  projectOpenAIKey,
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
  type Designer,
  type Proposal,
} from "./design";
import { PreviewError, sandbox } from "./sandbox";
import { validatePage } from "./validate";

type App = NonNullable<ReturnType<typeof appCredentials>>;
type Store = ReturnType<typeof publicationStore>;
type Meter = {
  spentMicros: number;
  spentUnits: number;
  usage: { input: number; output: number };
  generatedAt: string;
};
function usage(report: Record<string, unknown>): Meter {
  return {
    spentMicros: Number(report.spentMicros ?? 0),
    spentUnits: Number(report.spentUnits ?? 0),
    usage: (report.usage as Meter["usage"]) ?? { input: 0, output: 0 },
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
async function build(app: App, store: Store, job: PageJob, ask: Designer) {
  const save = (report: NativePageReport) =>
    store.checkpoint(job, { status: "building", report });
  await save({ stage: "Reading the website and its design system" });
  const source = await repositorySource(app, job.repository);
  const context = await inspectSite(job, source, ask).finally(() =>
    source.close(),
  );
  const archive = await repositoryArchive(app, job.repository);
  let feedback: ReturnType<typeof correction> | null = null;
  for (let round = 0; round < 3; round++) {
    let proposal: Proposal | undefined;
    try {
      await save({
        stage: round
          ? "Correcting the page · " + round + " of 2"
          : "Preparing native page changes",
      });
      proposal = await propose(job, source, context, ask, feedback);
      const { summary, design, path, setup, files } = proposal;
      await save({
        stage: "Building the site in isolation",
        summary,
        design,
        path,
        files: [...new Set([...Object.keys(setup), ...Object.keys(files)])],
      });
      const box = await sandbox(job.repository, archive);
      try {
        if (Object.keys(setup).length) await box.compile(setup);
        await box.build(
          path === proposal.reference && !proposal.index
            ? {}
            : { ...setup, ...files },
        );
        await save({ stage: "Checking desktop and mobile layouts" });
        const { desktop, mobile, checks } = await validatePage(
          box,
          job,
          proposal,
          ask,
        );
        await store.checkpoint(job, {
          status: job.kind === "preview" ? "preview" : "publishing",
          report: { checks, stage: "Page verified" },
          desktop,
          mobile,
          artifact: JSON.stringify(proposal),
        });
        return proposal;
      } finally {
        await box.cleanup();
      }
    } catch (error) {
      feedback = correction(error, proposal);
      if (feedback.code === "VISUAL_REVIEW" && feedback.message)
        await save({ checks: feedback.message.split("\n") });
      if (
        round === 2 ||
        ![
          "GITHUB_UNSAFE",
          "INVALID_PATH",
          "UNSAFE_EDIT",
          "MISSING_PASSAGE",
          "VISUAL_REVIEW",
          "BUILD_FAILED",
          "DESIGN_FAILED",
        ].includes(feedback.code) ||
        (feedback.code === "BUILD_FAILED" && !feedback.message)
      )
        throw error;
    }
  }
  throw new PreviewError("DESIGN_FAILED");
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

export async function runPublication(
  database: Database,
  vault: string,
  app: App,
) {
  const due = await nextPageBuild(database);
  if (!due) return;
  const { w, p, actor, revision } = due;
  const owner = { id: actor };
  const store = publicationStore(database, owner, w, p, revision, vault);
  const job = await store.claim();
  if (!job) return;
  const key = () => projectOpenAIKey(database, owner, w, p, vault);
  try {
    if (job.attempts > 2) throw new PreviewError("INTERRUPTED");
    if (job.artifact && job.kind === "preview") {
      await store.checkpoint(job, {
        status: "preview",
        report: { stage: "Page verified" },
      });
      return;
    }
    const ask = designer(
      async () => {
        await store.checkpoint(job, { status: "building", report: {} });
        return key();
      },
      async (meter) =>
        store.checkpoint(job, { status: "building", report: meter }),
      usage(job.report),
    );
    const page = job.artifact
      ? (JSON.parse(job.artifact) as Proposal)
      : await build(app, store, job, ask);
    if (job.kind === "pull_request") {
      await key();
      await publish(app, store, job, page);
    }
  } catch (error) {
    const code = problem(error);
    console.warn(JSON.stringify({ event: "page_build_failed", code }));
    await store.checkpoint(job, {
      status: "failed",
      report: { error: code, stage: "Build stopped" },
    });
  }
}
