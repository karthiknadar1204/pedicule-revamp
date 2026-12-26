import {
  linkCandidates,
  type InventorySnapshot,
  type WebsiteInventory,
} from "@repo/contracts";
import { ChevronRight, Pencil, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { time } from "../providers/format";
import { Business } from "./profile";
import {
  Facts,
  PageDetails,
  SiteDesign,
  Source,
  publicationDate,
} from "./page-details";

const sources = {
  sitemap: "Sitemap",
  bfs: "Website links",
  repo: "Repository",
};

function Pages({
  path,
  snapshot,
}: {
  path: string;
  snapshot: InventorySnapshot;
}) {
  const [filter, setFilter] = useState("");
  const [url, select] = useState("");
  const detail = snapshot.pages.find((page) => page.url === url);
  const query = filter.trim().toLocaleLowerCase();
  const pages = snapshot.pages.filter(
    (page) =>
      !query ||
      [
        page.title,
        page.h1,
        page.url,
        page.purpose,
        page.change,
        page.language,
        ...page.categories,
        ...page.headings,
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query),
  );
  return (
    <>
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground"
            aria-hidden
          />
          <Input
            className="pl-8"
            type="search"
            aria-label="Search pages"
            placeholder="Search titles, headings or URLs"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <span className="shrink-0 text-xs text-muted-foreground" role="status">
          {pages.length} of {snapshot.pages.length}
        </span>
      </div>
      {!pages.length && (
        <p className="text-muted-foreground">No pages match this search.</p>
      )}
      <ul className="divide-y">
        {pages.map((page) => (
          <li key={page.url}>
            <Button
              variant="ghost"
              className="h-auto w-full gap-3 px-1 py-3 text-left whitespace-normal"
              onClick={() => select(page.url)}
            >
              <span className="grid min-w-0 flex-1 gap-1">
                <span className="line-clamp-2">
                  {page.title || page.h1 || page.url}
                </span>
                <span className="truncate text-xs font-normal text-muted-foreground">
                  {page.url}
                </span>
                <span className="text-xs font-normal text-muted-foreground">
                  <span className="capitalize">{page.purpose}</span> · Version{" "}
                  {page.version} · {page.links.length} internal{" "}
                  {page.links.length === 1 ? "link" : "links"}
                </span>
              </span>
              {page.change !== "unchanged" && (
                <Badge variant="outline" className="capitalize">
                  {page.change}
                </Badge>
              )}
              <ChevronRight aria-hidden className="text-muted-foreground" />
            </Button>
          </li>
        ))}
      </ul>
      <DetailSheet
        open={!!detail}
        onOpenChange={(open) => {
          if (!open) select("");
        }}
      >
        <DetailContent>
          <DetailHeader>
            <SheetTitle>
              {detail?.title || detail?.h1 || "Page details"}
            </SheetTitle>
          </DetailHeader>
          <DetailBody>
            {detail && (
              <PageDetails page={detail} path={path} snapshot={snapshot} />
            )}
          </DetailBody>
        </DetailContent>
      </DetailSheet>
    </>
  );
}

function Summary({ snapshot }: { snapshot: InventorySnapshot }) {
  const { pages, digest, removed } = snapshot;
  const targets = linkCandidates(pages);
  return (
    <>
      <Facts
        rows={{
          Source: sources[snapshot.source],
          "Pages read": pages.length,
          Changes: ["new", "changed", "unchanged"]
            .map(
              (change) =>
                pages.filter((page) => page.change === change).length +
                " " +
                change,
            )
            .join(" · "),
          "Average words": digest.averageWordCount.toLocaleString(),
          "Oldest date": publicationDate(digest.oldestDate),
          "Newest date": publicationDate(digest.newestDate),
          Sections: digest.topSections
            .map(({ path, count }) => path + " (" + count + ")")
            .join(" · "),
          Categories: digest.categories.join(" · "),
        }}
      />
      {(snapshot.truncated || digest.truncated) && (
        <p className="text-muted-foreground">
          {snapshot.truncated &&
            "The scan reached its limit. Some pages may be missing. "}
          {digest.truncated &&
            "The summary includes a selection of the pages read."}
        </p>
      )}
      {!!digest.mostLinkedPages.length && (
        <section className="grid gap-3 border-t pt-4">
          <h3>Most linked pages</h3>
          <ol className="grid gap-2">
            {digest.mostLinkedPages.map(({ title, url, inboundLinks }) => (
              <li
                key={url}
                className="flex items-baseline justify-between gap-4"
              >
                {pages.some((p) => p.url === url && p.exact) ? (
                  <Source url={url} label={title || url} />
                ) : (
                  <span>{title || url}</span>
                )}
                <span className="shrink-0 text-xs text-muted-foreground">
                  {inboundLinks} incoming
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {targets.length > 0 && (
        <details>
          <summary>Internal link targets · {targets.length}</summary>
          <ul className="mt-3 grid gap-3">
            {targets.map(({ url, title, keywords }) => (
              <li key={url} className="grid gap-1">
                <Source url={url} label={title} />
                {keywords.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {keywords.join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {!!digest.sampleTitles.length && (
        <details>
          <summary>Sample page titles</summary>
          <ul className="mt-2 grid gap-2 text-muted-foreground">
            {digest.sampleTitles.map((title, i) => (
              <li key={i}>{title}</li>
            ))}
          </ul>
        </details>
      )}
      {digest.readme && (
        <blockquote className="border-l-2 pl-3">{digest.readme}</blockquote>
      )}
      {removed.length > 0 && (
        <details>
          <summary>Missing since previous scan · {removed.length}</summary>
          <ul className="mt-2 grid gap-2 text-muted-foreground">
            {removed.map((url) => (
              <li key={url}>{url}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function Coverage({ report }: { report: WebsiteInventory }) {
  const { snapshot } = report;
  return (
    <>
      {snapshot && <Summary snapshot={snapshot} />}
      <section className="grid gap-3 border-t pt-4">
        <h3>Latest scan</h3>
        <Facts
          rows={{
            Status: <span className="capitalize">{report.status}</span>,
            Started: report.startedAt && time(report.startedAt),
            Finished: report.finishedAt && time(report.finishedAt),
            Attempts: report.attempts,
            Processed: report.processed,
            Skipped: report.skipped.length,
          }}
        />
        {report.notes.map((note, i) => (
          <p key={i} className="text-muted-foreground">
            {note}
          </p>
        ))}
        {report.skipped.length > 0 && (
          <ul className="divide-y">
            {report.skipped.map(({ url, reason }, i) => (
              <li key={i} className="grid gap-1 py-2">
                <strong className="first-letter:uppercase">
                  {reason.replaceAll("_", " ")}
                </strong>
                <span className="text-muted-foreground">{url}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export function Findings({
  report,
  path,
  edit,
  profileState,
}: {
  report: WebsiteInventory;
  path: string;
  edit: (() => void) | null;
  profileState: ReactNode;
}) {
  const { snapshot, profile, profileLocked } = report;
  return (
    <>
      <DetailHeader>
        <SheetTitle>Website intelligence</SheetTitle>
        <SheetDescription>
          {snapshot
            ? "Last successful scan · " + time(snapshot.at)
            : "No successful scan yet"}
        </SheetDescription>
      </DetailHeader>
      <Tabs
        defaultValue={profile ? "business" : snapshot ? "pages" : "coverage"}
        className="min-h-0 flex-1 gap-0"
      >
        <div className="px-5 pt-4 sm:px-7">
          <TabsList aria-label="Website details" className="max-w-full">
            <TabsTrigger value="business">Business</TabsTrigger>
            <TabsTrigger value="pages" disabled={!snapshot}>
              Pages
            </TabsTrigger>
            <TabsTrigger value="style" disabled={!snapshot}>
              Style
            </TabsTrigger>
            <TabsTrigger value="coverage">Coverage</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="business" className="min-h-0 overflow-y-auto">
          <DetailBody>
            <div className="flex flex-wrap items-center gap-2 empty:hidden">
              {edit && (
                <Button variant="outline" size="sm" onClick={edit}>
                  <Pencil />
                  {profile ? "Edit business profile" : "Describe business"}
                </Button>
              )}
              {profileState}
            </div>
            {profile && <Business profile={profile} locked={profileLocked} />}
          </DetailBody>
        </TabsContent>
        <TabsContent value="pages" className="min-h-0 overflow-y-auto">
          <DetailBody>
            {snapshot && <Pages snapshot={snapshot} path={path} />}
          </DetailBody>
        </TabsContent>
        <TabsContent value="style" className="min-h-0 overflow-y-auto">
          <DetailBody>
            {snapshot && <SiteDesign path={path} snapshot={snapshot} />}
          </DetailBody>
        </TabsContent>
        <TabsContent value="coverage" className="min-h-0 overflow-y-auto">
          <DetailBody>
            <Coverage report={report} />
          </DetailBody>
        </TabsContent>
      </Tabs>
    </>
  );
}
