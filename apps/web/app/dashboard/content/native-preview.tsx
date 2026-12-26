import type { NativePreview } from "@repo/contracts";
import {
  ArrowUpRight,
  Check,
  Columns2,
  FileCode2,
  FilePlus2,
  GitCommitHorizontal,
  LoaderCircle,
  Monitor,
  PanelsTopLeft,
  RotateCw,
  Smartphone,
  TriangleAlert,
} from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { time, usd } from "../providers/format";

type Capture = NativePreview["captures"][number];

export function building(preview: NativePreview | null | undefined) {
  return preview?.status === "queued" || preview?.status === "running";
}

function label(capture: Capture, preview: NativePreview) {
  if (capture.baseline)
    return capture.path === "/" ? "Live homepage" : "Live page";
  if (capture.path === preview.route) return "Article";
  if (capture.path === preview.listing) return "Article listing";
  return capture.path === "/" ? "Homepage" : "Site page";
}

function Screenshot({
  src,
  capture,
  name,
}: {
  src: string;
  capture: Capture;
  name: string;
}) {
  const [failed, fail] = useState(false);
  if (failed)
    return (
      <div
        role="status"
        className="grid justify-items-center gap-3 py-16 text-muted-foreground"
      >
        Screenshot unavailable.
        <Button variant="outline" size="sm" onClick={() => fail(false)}>
          Reload screenshot
        </Button>
      </div>
    );
  return (
    <Image
      unoptimized
      width={capture.width}
      height={capture.height}
      alt={name + " at " + capture.path}
      src={src}
      className="mx-auto h-auto w-full"
      style={{ maxWidth: capture.width }}
      onError={() => fail(true)}
    />
  );
}

function Frames({
  preview,
  base,
  width,
  compare,
}: {
  preview: NativePreview;
  base: string;
  width: number;
  compare: boolean;
}) {
  const { captures, route } = preview;
  const pages = captures.filter((c) => c.width === width);
  const article = pages.find((c) => c.path === route && !c.baseline);
  const choices = compare ? pages.filter((c) => c !== article) : pages;
  const [selected, setPage] = useState<Capture>();
  const current =
    choices.find(
      (c) => c.path === selected?.path && !!c.baseline === !!selected.baseline,
    ) ??
    (compare
      ? (choices.find((c) => c.baseline && c.path !== "/") ??
        choices.find((c) => c.baseline))
      : article) ??
    choices[0];
  if (!current || !article)
    return (
      <p role="status">
        The article screenshot is unavailable for this screen size.
      </p>
    );
  const options = choices.map((c) => ({
    value: captures.indexOf(c),
    label: label(c, preview) + " · " + c.path,
  }));
  return (
    <div
      className={
        compare ? "grid min-w-0 items-start gap-4 md:grid-cols-2" : "min-w-0"
      }
    >
      {(compare ? [article, current] : [current]).map((capture, i) => {
        const index = captures.indexOf(capture);
        const name = label(capture, preview);
        const src = base + "/" + index;
        const picker = (!compare || i === 1) && options.length > 1;
        return (
          <figure
            key={i}
            className="grid min-w-0 overflow-hidden rounded-xl border bg-muted/30"
          >
            <figcaption className="flex min-w-0 items-center gap-2 border-b bg-muted/50 px-3 py-2">
              {picker ? (
                <Select
                  items={options}
                  value={index}
                  onValueChange={(v) => {
                    if (v != null) setPage(captures[v]);
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-fit min-w-0 max-w-full border-0 bg-transparent text-[13px] shadow-none dark:bg-transparent"
                    aria-label={
                      compare ? "Compare article with" : "Preview page"
                    }
                  >
                    <SelectValue className="min-w-0">
                      <span className="truncate">{name}</span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent
                    alignItemWithTrigger={false}
                    align="start"
                    className="w-72 max-w-[85vw]"
                  >
                    {options.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        <span className="wrap-anywhere whitespace-normal">
                          {o.label}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="shrink-0 text-[13px] font-medium">{name}</span>
              )}
              <span
                className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
                title={capture.path}
              >
                {capture.path}
              </span>
              <a
                href={src}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={
                  "Open " + name.toLowerCase() + " screenshot at full size"
                }
                title="Open at full size"
                className={buttonVariants({
                  variant: "ghost",
                  size: "icon-sm",
                })}
              >
                <ArrowUpRight />
              </a>
            </figcaption>
            <Screenshot key={src} capture={capture} src={src} name={name} />
          </figure>
        );
      })}
    </div>
  );
}

function Gallery({ preview, base }: { preview: NativePreview; base: string }) {
  const views = preview.captures
    .filter((c) => c.path === preview.route && !c.baseline)
    .sort((a, b) => b.width - a.width);
  const [width, resize] = useState(() =>
    window.matchMedia("(max-width: 640px)").matches
      ? views.at(-1)?.width
      : views[0]?.width,
  );
  const [compare, toggle] = useState(false);
  const current = views.find((c) => c.width === width);
  if (!current)
    return <p role="status">No screenshot of the article was saved.</p>;
  const comparable = preview.captures.some(
    (c) => c !== current && c.width === current.width,
  );
  return (
    <Tabs
      value={current.width}
      onValueChange={resize}
      className="min-w-0 gap-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <TabsList aria-label="Preview size">
          {views.map((view) => (
            <TabsTrigger
              key={view.width}
              value={view.width}
              className="px-2 text-[13px]"
            >
              {view.width > view.height ? (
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
        <span className="hidden text-xs text-muted-foreground sm:block">
          {current.width} × {current.height}
        </span>
        {comparable && (
          <Button
            size="sm"
            variant={compare ? "secondary" : "outline"}
            className="ml-auto"
            aria-pressed={compare}
            onClick={() => toggle(!compare)}
          >
            <Columns2 />
            Compare
          </Button>
        )}
      </div>
      <TabsContent value={current.width} className="min-w-0">
        <Frames
          preview={preview}
          base={base}
          compare={comparable && compare}
          width={current.width}
        />
      </TabsContent>
    </Tabs>
  );
}

function BuildNotes({ preview }: { preview: NativePreview }) {
  return (
    <div className="grid min-w-0 items-start gap-6 border-t pt-5 text-[13px] wrap-anywhere md:grid-cols-2">
      <section className="grid min-w-0 gap-3">
        <h3 className="text-sm font-medium">Website checks</h3>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Article</dt>
          <dd>{preview.route}</dd>
          <dt className="text-muted-foreground">Listing</dt>
          <dd>{preview.listing}</dd>
        </dl>
        {preview.checks.length > 0 ? (
          <ul className="grid gap-2 text-muted-foreground">
            {preview.checks.map((text, i) => (
              <li key={i} className="flex items-start gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-chart-3" />
                {text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No checks recorded.</p>
        )}
      </section>
      <section className="grid min-w-0 gap-3">
        <h3 className="text-sm font-medium">
          Proposed changes · {preview.files.length}{" "}
          {preview.files.length === 1 ? "file" : "files"}
        </h3>
        {preview.repository && (
          <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
            {preview.repository}
            {preview.sha && (
              <span
                className="inline-flex items-center gap-1 font-mono text-xs"
                title={preview.sha}
              >
                <GitCommitHorizontal className="size-3.5" />
                {preview.sha.slice(0, 8)}
              </span>
            )}
          </p>
        )}
        <ul className="grid min-w-0 gap-2">
          {preview.files.map((file) => {
            const Icon = file.created ? FilePlus2 : FileCode2;
            return (
              <li key={file.path} className="flex min-w-0 items-start gap-2">
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <code className="min-w-0 flex-1 text-xs leading-5">
                  {file.path}
                </code>
                <span className="text-xs leading-5 text-muted-foreground">
                  {file.created ? "Added" : "Updated"}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

export function WebsitePreview({
  preview,
  base,
  build,
}: {
  preview: NativePreview | null | undefined;
  base: string;
  build: (() => void) | null;
}) {
  const expiry = preview?.expiresAt;
  const [expired, expire] = useState(
    () => !!expiry && Date.parse(expiry) <= Date.now(),
  );
  useEffect(() => {
    if (!expiry) return;
    const timer = setTimeout(
      () => expire(true),
      Math.max(0, Date.parse(expiry) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiry]);
  if (!preview) {
    return (
      <div className="grid justify-items-center gap-3 rounded-xl border border-dashed p-8 text-center sm:py-14">
        <PanelsTopLeft className="size-6 text-muted-foreground" />
        <h2 className="text-base font-medium">
          Preview this article on your website
        </h2>
        <p className="max-w-md text-muted-foreground">
          Build an isolated copy of the connected repository to check the
          article on desktop and mobile. Your live website stays unchanged.
        </p>
        {build ? (
          <Button className="mt-1" onClick={build}>
            Build preview
          </Button>
        ) : (
          <p className="text-muted-foreground">
            The project owner can start a preview.
          </p>
        )}
      </div>
    );
  }
  const active = building(preview);
  const stale = expired || preview.status === "stale";
  const ready = preview.status === "ready" && !stale;
  const title = active
    ? preview.step
    : stale
      ? expired
        ? "Preview expired"
        : "Preview out of date"
      : ready
        ? "Preview ready"
        : "Preview failed";
  return (
    <div className="grid min-w-0 gap-5">
      <div
        className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground"
        role="status"
      >
        <Badge
          variant="secondary"
          className={
            ready
              ? "bg-chart-3/10 text-chart-3"
              : active
                ? "h-auto min-h-5 max-w-full whitespace-normal wrap-anywhere"
                : "bg-chart-4/10 text-chart-4"
          }
        >
          {active ? (
            <LoaderCircle className="animate-spin" />
          ) : ready ? (
            <Check />
          ) : (
            <TriangleAlert />
          )}
          {title}
        </Badge>
        <span>
          Revision {preview.revision} · {usd(preview.costMicros)}
          {preview.repairs > 0 &&
            " · " +
              preview.repairs +
              (preview.repairs === 1 ? " repair" : " repairs")}
        </span>
        {build && !ready && !active && (
          <Button
            size="sm"
            variant="outline"
            onClick={build}
            className="ml-auto"
          >
            <RotateCw />
            Retry preview
          </Button>
        )}
      </div>
      {active && (
        <p className="text-muted-foreground">
          The build runs in the background. You can leave this page and return
          later.
        </p>
      )}
      {!active && !ready && (
        <p className="wrap-anywhere">
          {preview.reason ||
            "Build a new preview against the latest approved revision and repository."}
        </p>
      )}
      {preview.warnings.length > 0 && (
        <ul className="grid min-w-0 gap-2 text-[13px] wrap-anywhere">
          {preview.warnings.map((text, i) => (
            <li key={i} className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-chart-4" />
              {text}
            </li>
          ))}
        </ul>
      )}
      {ready && (
        <>
          <Gallery
            preview={preview}
            base={base + "/" + encodeURIComponent(preview.id)}
          />
          <p className="text-xs text-muted-foreground">
            Sandbox screenshots · Unpublished
            {expiry && (
              <>
                {" "}
                · Available until <time dateTime={expiry}>{time(expiry)}</time>
              </>
            )}
          </p>
        </>
      )}
      {!active && <BuildNotes preview={preview} />}
    </div>
  );
}
