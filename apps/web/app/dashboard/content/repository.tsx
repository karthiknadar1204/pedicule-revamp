"use client";

import type { ConnectedRepository, RepositoryOption } from "@repo/contracts";
import { ArrowUpRight, ChevronRight, GitBranch } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";

export function ChooseRepository({
  options,
  choose,
  connected,
}: {
  options: RepositoryOption[];
  choose: (option: RepositoryOption) => void;
  connected: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const matching = options.filter((o) =>
    o.fullName.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <DetailSheet
      open={open}
      onOpenChange={(visible) => {
        setOpen(visible);
        setQuery("");
      }}
    >
      <SheetTrigger
        render={
          <Button variant={connected ? "outline" : "default"} size="sm" />
        }
      >
        {connected ? "Switch repository" : "Select repository"}
      </SheetTrigger>
      <DetailContent>
        <DetailHeader>
          <SheetTitle>Select repository</SheetTitle>
          <SheetDescription>
            Choose the codebase that serves this website. Pedicule checks the
            default branch without editing files.
          </SheetDescription>
          <Input
            aria-label="Search repositories"
            placeholder="Search repositories"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </DetailHeader>
        <DetailBody className="gap-1">
          {matching.map((option) => (
            <Button
              key={option.repositoryId}
              variant="ghost"
              className="h-auto justify-start gap-2 py-2 text-left whitespace-normal"
              onClick={() => {
                setOpen(false);
                choose(option);
              }}
            >
              <GitBranch />
              <span className="min-w-0 wrap-anywhere">{option.fullName}</span>
              <ChevronRight className="ml-auto text-muted-foreground" />
            </Button>
          ))}
          {!matching.length && (
            <p className="py-3 text-center text-muted-foreground">
              No matching repositories
            </p>
          )}
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}

const labels = {
  ready: "Ready",
  blog_required: "Blog setup required",
  attention: "Needs attention",
  unrelated: "Website mismatch",
};

export function RepositoryDetails({ repo }: { repo: ConnectedRepository }) {
  const { report } = repo;
  const fields = {
    "Default branch": repo.branch,
    "Last commit": repo.sha.slice(0, 8),
    "Website match": report.identity.join(" · ") || "No match",
    ...(report.confirmedHeadings?.length && {
      "Public headings found in code": report.confirmedHeadings
        .map((h) => h.heading)
        .join(" · "),
    }),
    Framework: report.framework,
    "Package manager": report.packageManager,
    Layout: report.layout,
    "Website folder": report.root,
    "Article format": report.format,
    "Article folder": report.directory ?? "None detected",
    ...(report.store && {
      "Article source": report.store.path,
      "Live URL pattern": report.store.pattern,
      "Matched articles": String(report.store.verifiedSlugs),
      "Verified fields": [
        report.store.titleKey,
        report.store.slugKey,
        report.store.bodyKey,
      ].join(" · "),
    }),
    Styles: report.styling,
    Metadata: report.metadata,
    Media: report.media ?? "None detected",
    Validation: report.validation.join(" · ") || "None detected",
    Deployment: report.deployment,
    "Branch protection": report.protectedBranch ? "Enabled" : "None detected",
    "Route conflicts": report.conflicts.join(" · ") || "None detected",
  };
  return (
    <div className="grid gap-2 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant="outline"
          className={
            report.status === "ready" ? "text-chart-3" : "text-chart-4"
          }
        >
          {labels[report.status]}
        </Badge>
        <span className="text-muted-foreground">
          {report.framework} · {repo.branch}
        </span>
        <DetailSheet>
          <SheetTrigger
            render={<Button variant="ghost" size="sm" className="ml-auto" />}
          >
            View analysis <ChevronRight />
          </SheetTrigger>
          <DetailContent>
            <DetailHeader>
              <SheetTitle>Repository analysis</SheetTitle>
              <SheetDescription className="wrap-anywhere">
                <a
                  href={
                    "https://github.com/" + repo.fullName + "/tree/" + repo.sha
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="text-foreground underline-offset-4 hover:underline"
                >
                  {repo.fullName} <ArrowUpRight className="inline size-3" />
                </a>
                <span className="mt-1 block">{report.reason}</span>
              </SheetDescription>
            </DetailHeader>
            <DetailBody>
              <dl className="divide-y text-sm">
                {Object.entries(fields).map(([label, value]) => (
                  <div
                    key={label}
                    className="grid gap-1 py-3 first:pt-0 sm:grid-cols-[11rem_minmax(0,1fr)]"
                  >
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="wrap-anywhere">{value}</dd>
                  </div>
                ))}
              </dl>
            </DetailBody>
          </DetailContent>
        </DetailSheet>
      </div>
      <p className="text-muted-foreground">{report.reason}</p>
    </div>
  );
}
