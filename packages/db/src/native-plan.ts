import { randomUUID, createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type {
  NativePreview,
  NativeImplementation,
  SetupRepository,
  SetupPreferences,
  ArticlePlan,
  EditorialHistory,
  ArticleCommand,
} from "@repo/contracts";
import {
  articleRuns as runs,
  latestManuscript,
  type ArticleRun,
} from "./article-schema";
import type { WebsiteSetup } from "./setup-types";
import { matches, type ProviderScope } from "./provider-targets";
import { required, WorkspaceError, type Tx } from "./tenant";

type Site = { url: string; setup?: WebsiteSetup | null };
export type NativeJob = {
  view: NativePreview;
  binding: string;
  due: string | null;
  sealed: string | null;
  diagnostics: string[];
  charges: Record<string, number>;
};

export function sourceFor(site: Site, ownerId: string) {
  const setup = site.setup;
  const repo = setup?.repository;
  const review = setup?.repositoryReview;
  const inspection = review?.inspection;
  const native = inspection?.implementation;
  if (
    !native ||
    !repo ||
    repo.ownerId !== ownerId ||
    setup?.githubJob ||
    setup?.reconnect ||
    review?.verdict !== "match" ||
    inspection.identity.verdict !== "match" ||
    inspection.proposal ||
    inspection.site !== site.url ||
    inspection.sha !== repo.sha ||
    native.root !== inspection.identity.root
  )
    return null;
  return { repo, native, author: setup?.editorial?.author, site: site.url };
}
export function binding(source: {
  repo: SetupRepository;
  native: NativeImplementation;
  author?: SetupPreferences["author"];
  site: string;
}) {
  const { repo, native, author, site } = source;
  return createHash("sha256")
    .update(
      JSON.stringify([
        repo.ownerId,
        repo.repositoryId,
        repo.installationId,
        repo.fullName,
        repo.branch,
        repo.sha,
        native.root,
        native.articles,
        native.suggestedRoute,
        native.forwarded,
        author?.name,
        author?.url,
        site,
      ]),
    )
    .digest("hex");
}
export function nativeDestination(
  site: string,
  native: NativeImplementation,
  plan: ArticlePlan,
  slug: string,
) {
  const { articles } = native;
  const origin = new URL(site);
  const base = origin.pathname.replace(/\/+$/, "");
  const pattern =
    articles.pattern ??
    (native.suggestedRoute ? native.suggestedRoute + "/{slug}" : null);
  const bad = () => {
    throw new WorkspaceError(409, "NATIVE_ROUTE");
  };
  if (
    !pattern ||
    !pattern.includes("{slug}") ||
    articles.kind === "uncertain" ||
    !slug ||
    /[\\/?#\p{Cc}]/u.test(slug) ||
    /^(?:\.|\.\.)$/.test(slug)
  )
    return bad();
  const path = pattern.replace("{slug}", encodeURIComponent(slug));
  const full = base && !path.startsWith(base + "/") ? base + path : path;
  const leaf = full.replace(/\/+$/, "");
  const listing = leaf.slice(0, leaf.lastIndexOf("/")) || "/";
  const route = new URL(full, origin);
  const target = plan.targetUrl ? new URL(plan.targetUrl) : null;
  if (
    target &&
    (target.hostname.replace(/^www\./, "") !==
      origin.hostname.replace(/^www\./, "") ||
      target.pathname.replace(/\/$/, "") !== route.pathname.replace(/\/$/, ""))
  )
    return bad();
  if (
    route.origin !== origin.origin ||
    !full.startsWith("/") ||
    full.startsWith("//") ||
    /[\\?#]/.test(full) ||
    native.forwarded.some((p) =>
      [full, full.slice(base.length)].some(
        (u) => p === "/" || p === u || u.startsWith(p + "/"),
      ),
    )
  )
    return bad();
  return {
    route: target?.pathname ?? route.pathname,
    listing: new URL(listing, origin).pathname,
  };
}
export function approved(
  run: Pick<ArticleRun, "plan" | "editorial" | "draft">,
) {
  const { plan, editorial, draft } = run;
  const last = editorial?.revisions.at(-1);
  return plan &&
    draft &&
    editorial?.state === "approved" &&
    last?.report &&
    !last.report.issues.some((i) => i.severity === "block") &&
    last.revision === editorial.decisions.at(-1)?.revision &&
    last.title === plan.title &&
    last.description === plan.description &&
    (!last.slug || last.slug === plan.slug) &&
    last.markdown === draft.markdown
    ? last.revision
    : null;
}
export function queueNative(
  site: Site | undefined | null,
  ownerId: string,
  plan: ArticlePlan | undefined | null,
  history: EditorialHistory,
  now: Date,
  manual: boolean,
): NativeJob | undefined {
  const source = site && sourceFor(site, ownerId);
  if (!plan || !source) {
    if (manual) throw new WorkspaceError(409, "NATIVE_REPOSITORY");
    return;
  }
  const { repo, native } = source;
  let destination;
  try {
    destination = nativeDestination(source.site, native, plan, plan.slug);
  } catch (error) {
    if (manual) throw error;
    return;
  }
  return {
    binding: binding(source),
    due: now.toISOString(),
    sealed: null,
    diagnostics: [],
    charges: {},
    view: {
      id: randomUUID(),
      status: "queued",
      revision: required(history.revisions.at(-1)).revision,
      step: "Waiting for an isolated build",
      ...destination,
      sha: repo.sha,
      repository: repo.fullName,
      files: [],
      checks: [],
      warnings: [],
      reason: null,
      costMicros: 0,
      repairs: 0,
      captures: [],
      expiresAt: null,
    },
  };
}
export function nativeView(
  job: NativeJob | null,
  site: Site,
  ownerId: string,
  history: EditorialHistory | null,
  superseded: boolean,
) {
  if (!job) return null;
  const source = sourceFor(site, ownerId);
  if (
    !source ||
    binding(source) !== job.binding ||
    history?.state !== "approved" ||
    history.revisions.at(-1)?.revision !== job.view.revision ||
    superseded
  ) {
    return {
      ...job.view,
      status: "stale" as const,
      captures: [],
      reason:
        "The approved revision or repository settings changed. Check the connection and build a new preview.",
    };
  }
  return job.view;
}
export async function requestNative(
  tx: Tx,
  scope: ProviderScope,
  actor: string,
  site: Site,
  command: Extract<ArticleCommand, { action: "implement" }>,
  now: Date,
) {
  const where = and(
    matches(scope, runs),
    eq(runs.id, command.id),
    latestManuscript,
  );
  const [run] = await tx.select().from(runs).where(where).for("update");
  if (
    !run ||
    run.status !== "completed" ||
    run.requesterId !== actor ||
    site.url !== run.input.profile.url ||
    run.updatedAt.toISOString() !== command.updatedAt ||
    !approved(run)
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const view = nativeView(
    run.context.native ?? null,
    site,
    actor,
    run.editorial,
    false,
  );
  if (
    view &&
    (["queued", "running"].includes(view.status) ||
      (view.status === "ready" &&
        view.expiresAt &&
        Date.parse(view.expiresAt) > +now))
  )
    throw new WorkspaceError(409, "CONTENT_CHANGED");
  const native = queueNative(
    site,
    actor,
    run.plan,
    required(run.editorial),
    now,
    true,
  );
  await tx
    .update(runs)
    .set({ context: { ...run.context, native }, updatedAt: now })
    .where(where);
}
