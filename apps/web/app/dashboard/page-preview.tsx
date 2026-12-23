"use client";

import { useState } from "react";
import Image from "next/image";
import { ArrowUpRight, Expand, ImageOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { normalizeWebsite } from "@repo/contracts";

function Snapshot({ url, src }: { url: URL; src: string }) {
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">(
    "loading",
  );
  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border bg-muted/30">
      <figcaption className="flex items-center gap-2 px-3 py-2 text-xs">
        <span className="size-2 shrink-0 rounded-full bg-chart-3" aria-hidden />
        <a
          className="min-w-0 truncate text-muted-foreground hover:text-foreground"
          href={url.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {url.host}
          {url.pathname} <ArrowUpRight aria-hidden className="inline size-3" />
        </a>
        {status === "ready" && (
          <Button
            className="ml-auto h-6"
            size="sm"
            variant="ghost"
            nativeButton={false}
            render={<a href={src} target="_blank" rel="noopener noreferrer" />}
          >
            <Expand aria-hidden /> Full size
          </Button>
        )}
      </figcaption>
      {status === "unavailable" ? (
        <p className="flex items-center gap-2 border-t p-3 text-xs text-muted-foreground">
          <ImageOff className="size-4" aria-hidden /> Screenshot unavailable.
          Open the page above to view it.
        </p>
      ) : (
        <div className="relative aspect-[8/5] border-t">
          {status === "loading" && (
            <Skeleton
              aria-label="Capturing current page"
              className="absolute inset-0 rounded-none"
            />
          )}
          <Image
            unoptimized
            width={1280}
            height={800}
            src={src}
            onLoad={() => setStatus("ready")}
            onError={() => setStatus("unavailable")}
            alt={"Screenshot of " + url.host + url.pathname}
            className={status === "ready" ? "block w-full" : "opacity-0"}
          />
        </div>
      )}
    </figure>
  );
}

export function PagePreview({
  url,
  scope,
}: {
  url: string | null;
  scope: string;
}) {
  const page = url && normalizeWebsite(url);
  if (!page) return null;
  const input = new URLSearchParams(scope);
  const params = new URLSearchParams({
    workspace: input.get("workspace") ?? "",
    project: input.get("project") ?? "",
  });
  params.set("page", page.href);
  const src = "/page-preview?" + params;
  return <Snapshot key={src} url={page} src={src} />;
}
