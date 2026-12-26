import { safeUrl, type InventorySnapshot } from "@repo/contracts";
import { ArrowUpRight, Expand, ImageOff } from "lucide-react";
import Image from "next/image";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

type Snapshot = InventorySnapshot;
export type Page = Snapshot["pages"][number];

const day = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});
export function publicationDate(value: string | null) {
  if (!value) return null;
  const date = Date.parse(value);
  return Number.isFinite(date) ? (
    <time dateTime={value}>{day.format(date)}</time>
  ) : (
    value
  );
}

export function Source({ url, label }: { url: string; label?: string }) {
  if (!safeUrl(url)) return <span>{label ?? url}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="w-fit text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
    >
      {label ?? url} <ArrowUpRight className="inline size-3.5" aria-hidden />
    </a>
  );
}

export function Facts({ rows }: { rows: Record<string, ReactNode> }) {
  return (
    <dl className="grid gap-3">
      {Object.entries(rows).map(
        ([label, value]) =>
          value !== null &&
          value !== undefined &&
          value !== "" &&
          value !== false && (
            <div
              key={label}
              className="grid gap-1 sm:grid-cols-[8rem_minmax(0,1fr)]"
            >
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

function Preview({ src, url }: { src: string; url: string }) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  return (
    <figure className="overflow-hidden rounded-lg border bg-muted/20">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
        <Source url={url} />
        {status === "ready" && (
          <Button
            size="xs"
            variant="outline"
            nativeButton={false}
            render={<a href={src} target="_blank" rel="noopener noreferrer" />}
          >
            <Expand /> Full size
          </Button>
        )}
      </figcaption>
      {status === "failed" ? (
        <p className="flex items-center gap-2 border-t p-3 text-muted-foreground">
          <ImageOff className="size-4" /> Screenshot unavailable
        </p>
      ) : (
        <div className="relative border-t">
          {status === "loading" && (
            <Skeleton
              className="absolute inset-0 rounded-none"
              aria-label="Loading screenshot"
            />
          )}
          <Image
            unoptimized
            width={1280}
            height={800}
            src={src}
            alt={"Screenshot of " + url}
            className="h-auto w-full"
            onLoad={() => setStatus("ready")}
            onError={() => setStatus("failed")}
          />
        </div>
      )}
    </figure>
  );
}

function screenshot(path: string, snapshot: Snapshot, url: string) {
  return path + "/preview?" + new URLSearchParams({ id: snapshot.id, url });
}

export function PageDetails({
  page,
  snapshot,
  path,
}: {
  page: Page;
  snapshot: Snapshot;
  path: string;
}) {
  const links = new Set(page.links);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        <Badge variant="secondary" className="capitalize">
          {page.purpose}
        </Badge>
        <span className="capitalize">{page.change}</span>
        <span>· Version {page.version}</span>
        <span>
          · {page.wordCount.toLocaleString()}{" "}
          {page.wordCount === 1 ? "word" : "words"}
        </span>
      </div>
      {page.exact && snapshot.source !== "repo" ? (
        <Preview src={screenshot(path, snapshot, page.url)} url={page.url} />
      ) : page.exact ? (
        <Source url={page.url} />
      ) : (
        <p className="text-muted-foreground">
          Estimated repository path · {page.url}
        </p>
      )}
      {page.description && <p>{page.description}</p>}
      <Facts
        rows={{
          "Page heading": page.h1,
          Canonical: page.canonical && <Source url={page.canonical} />,
          Language: page.language,
          Brand: page.brand,
          Published: publicationDate(page.published),
          Modified: publicationDate(page.modified),
          Categories: page.categories.join(" · "),
          "Schema types": page.structuredTypes.join(" · "),
        }}
      />
      {page.headings.length > 0 && (
        <section className="grid gap-2">
          <h3>Page outline</h3>
          <ol className="grid gap-1">
            {page.headings.map((heading, i) => (
              <li key={i} className="flex gap-3">
                <span className="text-muted-foreground">
                  H{page.headingLevels[i]}
                </span>
                {heading}
              </li>
            ))}
          </ol>
        </section>
      )}
      {page.sample && (
        <blockquote className="border-l-2 pl-3 text-muted-foreground">
          {page.sample}
        </blockquote>
      )}
      {page.structuredData.length > 0 && (
        <details>
          <summary>Structured data</summary>
          <ul className="mt-3 grid gap-2 text-muted-foreground">
            {page.structuredData.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </details>
      )}
      {page.navigation.length > 0 && (
        <details>
          <summary>Navigation · {page.navigation.length}</summary>
          <ul className="mt-3 grid gap-2">
            {page.navigation.map(({ text, url }, i) => (
              <li key={i}>
                <Source label={text} url={url} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {links.size > 0 && (
        <details>
          <summary>Internal links · {links.size}</summary>
          <ul className="mt-3 grid gap-2">
            {Array.from(links, (url) => (
              <li key={url}>
                <Source url={url} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function SiteDesign({
  path,
  snapshot,
}: {
  path: string;
  snapshot: Snapshot;
}) {
  const { design, url, pages } = snapshot;
  const home = pages.find((page) => page.purpose === "home");
  const previewUrl = home?.url ?? url;
  return (
    <>
      {design.screenshot && previewUrl && (
        <Preview
          key={snapshot.id}
          src={screenshot(path, snapshot, previewUrl)}
          url={previewUrl}
        />
      )}
      <Facts
        rows={{
          "Served URL": snapshot.source !== "repo" && <Source url={url} />,
          Brand: home?.brand,
          Logo: design.logo && <Source label="Open logo" url={design.logo} />,
          Fonts: design.fonts.join(" · "),
          Colors: design.colors.length ? (
            <ul className="flex flex-wrap gap-2">
              {design.colors.map((color) => (
                <li
                  key={color}
                  className="flex items-center gap-2 rounded-md border px-2 py-1 text-xs"
                >
                  <span
                    className="size-4 rounded-sm border"
                    style={{ backgroundColor: color }}
                  />
                  {color}
                </li>
              ))}
            </ul>
          ) : (
            "No colors found"
          ),
        }}
      />
      {home?.navigation.length ? (
        <section className="grid gap-2">
          <h3>Homepage navigation</h3>
          <ul className="grid gap-2">
            {home.navigation.map(({ url, text }, i) => (
              <li key={i}>
                <Source url={url} label={text} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
