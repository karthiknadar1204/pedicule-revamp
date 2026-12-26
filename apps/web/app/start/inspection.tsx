"use client";

import type {
  NativeImplementation,
  PreviewComparison,
  RepositoryInspection,
  RepositoryPreview,
  SetupState,
} from "@repo/contracts";
import { Columns2, Monitor, RefreshCw, Smartphone } from "lucide-react";
import Image from "next/image";
import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  SheetClose,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { projectAPI } from "./paths";

export function inspectionSummary(site: SetupState) {
  const review = site.repositoryReview;
  if (review?.verdict === "failed")
    return "Website inspection failed. Recheck the repository to retry.";
  const inspection = review?.inspection;
  if (!inspection)
    return review?.verdict === "unknown"
      ? "There is too little evidence to verify the website match."
      : null;
  if (inspection.proposal)
    return "A different website path was found. Verify the suggested address before building.";
  switch (inspection.identity.verdict) {
    case "mismatch":
      return review.matches > 1
        ? "Several other repositories match this website. Choose the correct one below."
        : "This repository does not match the website. Choose another repository.";
    case "ambiguous":
      return "Several applications could serve this website. No application was selected.";
    case "unknown":
      return "There is too little evidence to verify the website match.";
    case "match":
      if (!inspection.preview)
        return "No build preview is available. Recheck the repository.";
      return inspection.preview.status === "complete"
        ? null
        : inspection.preview.reason;
  }
}

function Facts({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3 border-t pt-5">
      <h3 className="font-medium">{title}</h3>
      <dl className="grid grid-cols-1 gap-y-3 text-sm sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-4">
        {children}
      </dl>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className="min-w-0 sm:contents">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Paths({ label, values }: { label: string; values: string[] }) {
  if (!values.length) return null;
  return (
    <Fact label={label}>
      <div className="grid grid-cols-1 gap-1 font-mono text-xs leading-5">
        {values.slice(0, 3).map((value) => (
          <span key={value}>{value}</span>
        ))}
        {values.length > 3 && (
          <details>
            <summary
              className="cursor-pointer font-sans text-muted-foreground hover:text-foreground"
              aria-label={"More " + label.toLowerCase()}
            >
              Show {values.length - 3} more
            </summary>
            {values.slice(3).map((value) => (
              <div key={value}>{value}</div>
            ))}
          </details>
        )}
      </div>
    </Fact>
  );
}

function Evidence({ inspection }: { inspection: RepositoryInspection }) {
  const { identity, proposal } = inspection;
  return (
    <Facts title="Website match">
      <Fact label="Result">
        <ul className="grid gap-1">
          {identity.signals.map((signal) => (
            <li key={signal}>{signal}</li>
          ))}
        </ul>
      </Fact>
      {proposal && (
        <Fact label="Suggested address">
          {proposal} · The current website address is unchanged.
        </Fact>
      )}
      {identity.root !== null && (
        <Fact label="Application">{identity.root || "Repository root"}</Fact>
      )}
      {identity.root === null && (
        <Paths
          label="Candidates"
          values={identity.candidates.map((root) => root || "Repository root")}
        />
      )}
      <Fact label="Scope">
        {inspection.files} {inspection.files===1?"file":"files"} · {inspection.excluded} excluded ·{" "}
        {inspection.pages} {inspection.pages===1?"page":"pages"} · {inspection.deployments} {inspection.deployments===1?"deployment":"deployments"}
      </Fact>
      {identity.assets.named > 0 && (
        <Fact label="Website files">
          {identity.assets.found} of {identity.assets.named} found
        </Fact>
      )}
    </Facts>
  );
}

const formats = {
  mdx: "MDX",
  markdown: "Markdown",
  structured: "Structured collection",
  pages: "Individual pages",
  forwarded: "Forwarded articles",
  uncertain: "Unconfirmed destination",
  none: "No article section detected",
};

function Implementation({ app }: { app: NativeImplementation }) {
  const { articles, forwarded } = app;
  const { store } = articles;
  return (
    <>
      <Facts title="Implementation">
        <Fact label="Framework">
          {[app.framework, app.routing, app.packageManager]
            .filter(Boolean)
            .join(" · ")}
        </Fact>
        <Fact label="Build">{app.buildCommand}</Fact>
        <Paths label="Public routes" values={app.exampleRoutes} />
        <Paths label="Internal links" values={app.internalLinks} />
        <Paths label="Reserved paths" values={app.occupied} />
        {forwarded.length > 0 && (
          <Fact label="Forwarding">
            These routes serve content from elsewhere. This repository cannot
            build that content.
          </Fact>
        )}
        <Paths label="Forwarded paths" values={forwarded} />
      </Facts>
      <Facts title="Article conventions">
        <Fact label="Source">
          <strong>{formats[articles.kind]}</strong> · {articles.reason}
        </Fact>
        <Fact label="Directory">{articles.directory}</Fact>
        <Fact label="URL pattern">{articles.pattern}</Fact>
        <Fact label="Template">{articles.template}</Fact>
        {store && (
          <>
            <Fact label="Collection">
              {[store.path, ...store.collection].join(" › ")}
            </Fact>
            <Fact label="Article fields">{store.fields.join(", ")}</Fact>
            <Fact label="Structure">
              {store.matched} matching entries · Title in {store.titleKey} ·
              Slug in {store.slugKey} ·{" "}
              {store.order === "sorted" ? "Sorted" : "Insert at " + store.order}
            </Fact>
          </>
        )}
        <Fact label="Front matter">{articles.frontmatter.join(", ")}</Fact>
        {["mdx", "markdown"].includes(articles.kind) && (
          <Fact label="Formatting">
            {articles.dated ? "Dated filenames" : "Undated filenames"} ·{" "}
            {articles.bodyHeading ? "Heading in body" : "No body heading"}
          </Fact>
        )}
        <Paths label="Article paths" values={app.articleRoutes} />
        {app.suggestedRoute && (
          <Fact label="Suggested path">{app.suggestedRoute} · Unverified</Fact>
        )}
      </Facts>
      <Facts title="Design and metadata">
        <Paths label="Layouts" values={app.layouts} />
        <Paths label="Components" values={app.components} />
        <Paths label="Styles" values={app.styles} />
        <Fact label="Fonts">{app.fonts.join(", ")}</Fact>
        {app.colors.length > 0 && (
          <Fact label="Colors">
            <ul className="flex flex-wrap gap-2">
              {app.colors.map((color) => (
                <li
                  className="flex min-w-0 items-center gap-1.5 text-xs"
                  key={color}
                >
                  <span
                    aria-hidden
                    className="size-3 shrink-0 rounded-full border"
                    style={{ backgroundColor: color.split(": ")[1] }}
                  />
                  {color}
                </li>
              ))}
            </ul>
          </Fact>
        )}
        <Paths label="Images" values={app.images} />
        <Paths label="Metadata" values={app.metadata} />
        <Paths label="Open Graph" values={app.openGraph} />
        <Paths label="Sitemaps" values={app.sitemaps} />
      </Facts>
    </>
  );
}

type Complete = Extract<RepositoryPreview, { status: "complete" }>;

function Screenshot({
  capture,
  src,
  live,
}: {
  capture: PreviewComparison;
  src: string;
  live: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const page = live ? capture.live : capture;
  const label = live ? "Live website" : "Repository build";
  return (
    <figure className="min-w-0 overflow-hidden rounded-lg border">
      <figcaption className="flex flex-wrap items-center justify-between gap-1 border-b bg-muted/40 px-3 py-2">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">
          {capture.width} × {capture.height}
        </span>
      </figcaption>
      {!page || failed ? (
        <p role="status" className="p-4 text-muted-foreground">
          {!page
            ? "The live page was unavailable."
            : "Screenshot unavailable. Recheck to refresh."}
        </p>
      ) : (
        <>
          <Image
            unoptimized
            width={capture.width}
            height={capture.height}
            src={src}
            alt={label + " at " + capture.path}
            className="mx-auto h-auto w-full"
            style={{ maxWidth: capture.width }}
            onError={() => setFailed(true)}
          />
          <div className="grid gap-1 border-t px-3 py-2 text-xs">
            <span>{page.title || "No page title"}</span>
            {page.heading !== page.title && <span className="text-muted-foreground">
              {page.heading || "No main heading"}
            </span>}
            {page.overflow > 0 && (
              <span className="text-destructive">
                Horizontal overflow of {page.overflow} px
              </span>
            )}
          </div>
        </>
      )}
    </figure>
  );
}

function Preview({
  base,
  preview,
  retry,
}: {
  base: string;
  preview: Complete;
  retry: ReactNode;
}) {
  const { captures } = preview;
  const paths = [...new Set(captures.map((c) => c.path))];
  const [path, setPath] = useState(paths[0]);
  const [expired, setExpired] = useState(
    () => Date.parse(preview.expiresAt) <= Date.now(),
  );
  useEffect(() => {
    const timeout = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(preview.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [preview.expiresAt]);
  if (expired || !captures.length)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status">
          {expired ? "Screenshots expired." : "Screenshots unavailable."}
        </p>
        {retry}
      </div>
    );
  const views = captures
    .filter((c) => c.path === path)
    .sort((a, b) => b.width - a.width);
  const items = paths.map((value) => ({
    value,
    label: value === "/" ? "Homepage" : value,
  }));
  return (
    <Tabs defaultValue={views[0]?.width} className="min-w-0 gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <Select
          items={items}
          value={path}
          onValueChange={(value) => {
            if (value) setPath(value);
          }}
        >
          <SelectTrigger
            className="w-full min-w-0 sm:w-1/2"
            aria-label="Page to compare"
          >
            <SelectValue className="min-w-0">
              <span className="truncate">
                {items.find((item) => item.value === path)?.label}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {items.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                <span className="whitespace-normal wrap-anywhere">{label}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <TabsList aria-label="Screen size">
          {views.map(({ width, height }) => (
            <TabsTrigger key={width} value={width}>
              {width > height ? (
                <>
                  <Monitor />
                  Desktop
                </>
              ) : (
                <>
                  <Smartphone />
                  Mobile
                </>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {views.map((capture) => {
        const src = base + "/" + captures.indexOf(capture);
        const { live } = capture;
        return (
          <TabsContent
            key={src}
            value={capture.width}
            className="grid min-w-0 gap-3"
          >
            <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
              <Screenshot capture={capture} src={src + "/live"} live />
              <Screenshot capture={capture} src={src + "/build"} live={false} />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="secondary">
                {
                  {
                    server: "Server rendered",
                    prerender: "Prerendered",
                    static: "Static",
                  }[capture.mode]
                }
              </Badge>
              {live && (
                <>
                  <span>
                    {(
                      (100 * live.pixelsChanged) /
                      (capture.width * capture.height)
                    ).toFixed(1)}
                    % of pixels differ
                  </span>
                  {live.title!==capture.title && <span className="text-amber-600 dark:text-amber-400">· Different title</span>}
                  {live.heading!==capture.heading && <span className="text-amber-600 dark:text-amber-400">· Different heading</span>}
                  <span>
                    ·{" "}
                    {live.canonicalMatches
                      ? "Canonical URL matches"
                      : "Canonical URL differs"}
                  </span>
                  <span>
                    ·{" "}
                    {live.missingLinks
                      ? live.missingLinks +
                        (live.missingLinks === 1
                          ? " missing link"
                          : " missing links")
                      : "No missing links"}
                  </span>
                </>
              )}
            </div>
          </TabsContent>
        );
      })}
    </Tabs>
  );
}

export function Inspection({
  site,
  inspection,
  pending,
  recheck,
}: {
  site: SetupState;
  inspection: RepositoryInspection;
  pending: boolean;
  recheck: () => void;
}) {
  const { preview, implementation, identity } = inspection;
  const retry = (
    <SheetClose
      render={
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={recheck}
        />
      }
    >
      <RefreshCw />
      Recheck repository
    </SheetClose>
  );
  return (
    <DetailSheet>
      <SheetTrigger render={<Button size="sm" variant="secondary" />}>
        <Columns2 />
        View inspection
      </SheetTrigger>
      <DetailContent className="data-[side=right]:sm:max-w-[min(94vw,70rem)]">
        <DetailHeader>
          <SheetTitle>Repository inspection</SheetTitle>
          <SheetDescription>
            {site.repository?.fullName} · {inspection.site}
          </SheetDescription>
        </DetailHeader>
        <DetailBody className="text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={
                identity.verdict === "mismatch" ? "destructive" : "secondary"
              }
            >
              {
                {
                  match: "Website matched",
                  unknown: "Match inconclusive",
                  mismatch: "Website mismatch",
                  ambiguous: "Multiple applications",
                }[identity.verdict]
              }
            </Badge>
            <span className="text-xs text-muted-foreground">
              {new Date(inspection.inspectedAt).toLocaleString()}
            </span>
          </div>
          {preview?.status === "complete" ? (
            <Preview
              key={preview.id}
              preview={preview}
              base={
                projectAPI(site) +
                "/setup/github/preview/" +
                encodeURIComponent(preview.id)
              }
              retry={retry}
            />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="status">{inspectionSummary(site)}</p>
              {retry}
            </div>
          )}
          <Evidence inspection={inspection} />
          {implementation && <Implementation app={implementation} />}
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}
