"use client";
import css from "./readings.module.css";

import { googleFailure, type SearchDashboard } from "@repo/contracts";
import { ArrowUpRight, Check, Copy, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { failureText } from "../google/status";
import { useMutation } from "../mutation";

function Inspect({ url, page }: { url: string; page: string }) {
  return (
    <a
      className="inline-flex max-w-full items-start gap-1.5 text-foreground hover:underline"
      href={url}
      target="_blank"
      rel="noreferrer"
      title={"Inspect " + page + " in Search Console"}
    >
      <span className="break-all whitespace-normal">{page}</span>
      <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
    </a>
  );
}

function CopyInstructions({
  requests,
}: {
  requests: SearchDashboard["requests"];
}) {
  const [message, setMessage] = useState("");
  async function copy() {
    const text = [
      "Open these Search Console inspection links one at a time.",
      "Wait for each result. Skip indexed pages. For remaining pages, choose Request indexing and wait for confirmation. Stop if Google asks for sign-in or reports a daily limit.",
      "Report confirmed requests, already indexed pages and anything left to do. Record confirmed requests in Pedicule manually.",
      ...requests.map((r) => r.inspect),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Instructions copied");
    } catch {
      setMessage("Clipboard unavailable");
    }
  }
  return (
    <Button variant="outline" size="sm" onClick={copy}>
      <Copy />
      {message || "Copy instructions"}
    </Button>
  );
}

export function Indexing({
  data,
  path,
  settings,
}: {
  data: SearchDashboard;
  path: string;
  settings: string;
}) {
  const router = useRouter();
  const { run, pending, error } = useMutation();
  const { indexing, requests, requested, manage } = data;
  const link = data.report.link;
  if (!link) return null;
  const property = link.property;
  const dates = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: property.timeZone,
  });
  const when = (value: string | null) =>
    value ? (
      <time dateTime={value} title={value}>
        {dates.format(new Date(value))}
      </time>
    ) : (
      "—"
    );
  const inspect = (page: string) =>
    "https://search.google.com/search-console/inspect?" +
    new URLSearchParams({ resource_id: property.id, id: page });
  const pages = indexing?.pages ?? [];
  const indexed = pages.filter((row) => row.indexedAt).length;
  const history = Object.entries(requested).filter(
    ([page]) => !pages.some((p) => p.page === page),
  );
  return (
    <div className="grid min-w-0 gap-5 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h2>URL inspection</h2>
          <p className="text-muted-foreground">
            {indexing ? (
              <>
                {indexed} of {pages.length} pages confirmed indexed · Last check{" "}
                {when(indexing.checkedAt)}
              </>
            ) : (
              "No inspection results yet. Checks run with Search Console imports."
            )}
          </p>
        </div>
        {manage && (
          <Link
            href={settings + "#sitemap"}
            className={buttonVariants({ size: "sm", variant: "outline" })}
          >
            Sitemap status <ArrowUpRight />
          </Link>
        )}
      </div>
      {indexing?.issue && (
        <Card role="alert" className="flex-row items-start gap-3 p-4">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="grid gap-1">
            <strong>
              {indexing.issue === "lost"
                ? "The latest checks failed after earlier successful inspections."
                : "Google did not return any inspection results."}
            </strong>
            <p className="text-muted-foreground">
              Check the account’s access to {property.id} and review the errors
              below.{" "}
              {manage && (
                <Link className="underline" href={settings}>
                  Google connections
                </Link>
              )}
            </p>
          </div>
        </Card>
      )}
      {pages.length > 0 && (
        <Card className="min-w-0 gap-0 overflow-hidden py-0">
          <Table className={css.readings} aria-label="URL inspection results">
            <TableHeader>
              <TableRow>
                <TableHead>Page</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Checked</TableHead>
                <TableHead>Last crawl</TableHead>
                <TableHead>First confirmed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pages.map((row) => {
                const failure = googleFailure.safeParse(row.error);
                const note = failure.success
                  ? failureText[failure.data]
                  : row.coverage;
                const marked = requested[row.page];
                return (
                  <TableRow key={row.page}>
                    <TableCell className="max-w-sm min-w-52">
                      <Inspect url={inspect(row.page)} page={row.page} />
                      {marked && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Request recorded {when(marked)}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="max-w-xs min-w-44 whitespace-normal">
                      <Badge
                        variant={
                          row.error
                            ? "destructive"
                            : row.indexedAt
                              ? "secondary"
                              : "outline"
                        }
                      >
                        {row.error ? (
                          "Check failed"
                        ) : row.indexedAt ? (
                          <>
                            <Check /> Indexed
                          </>
                        ) : row.verdict === "FAIL" ? (
                          "Not indexed"
                        ) : (
                          "Unconfirmed"
                        )}
                      </Badge>
                      {note && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {note}
                        </p>
                      )}
                    </TableCell>
                    <TableCell data-label="Checked">
                      {when(row.checkedAt)}
                    </TableCell>
                    <TableCell data-label="Last crawl">
                      {when(row.lastCrawledAt)}
                    </TableCell>
                    <TableCell data-label="First indexed">
                      {when(row.indexedAt)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}
      <Card className="min-w-0 gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>Indexing requests</h2>
          {manage && requests.length > 0 && (
            <CopyInstructions requests={requests} />
          )}
        </div>
        <p className="text-muted-foreground">
          {requests.length
            ? manage
              ? "Open each page in Search Console. Skip pages already on Google. Choose Request indexing for the rest, then record each confirmed request here."
              : "Ask a project administrator to request indexing for these pages in Search Console."
            : link.error
              ? failureText[link.error]
              : !data.articles.length
                ? "A live site scan is needed to find newly published articles."
                : "No live articles from the past seven days need a request."}
        </p>
        {requests.length > 0 && (
          <ul className="divide-y">
            {requests.map(({ page, inspect }) => (
              <li
                key={page}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <Inspect page={page} url={inspect} />
                {manage && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      run(async (send) => {
                        await send(
                          path + "/requested",
                          "POST",
                          {
                            page,
                            linkId: link.id,
                          },
                          {
                            INDEX_REQUEST_UNAVAILABLE:
                              "This page is no longer eligible for a request. Refresh to see current results.",
                          },
                        );
                        router.refresh();
                      })
                    }
                  >
                    Mark as requested
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p className="text-destructive" role="alert">
            {error}
          </p>
        )}
        {history.map(([page, date]) => (
          <div className="flex flex-wrap justify-between gap-2" key={page}>
            <Inspect page={page} url={inspect(page)} />
            <span className="text-muted-foreground">
              Request recorded {when(date)}
            </span>
          </div>
        ))}
      </Card>
    </div>
  );
}
