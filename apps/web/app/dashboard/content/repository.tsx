"use client";

import type { ConnectedRepository, RepositoryOption } from "@repo/contracts";
import { ArrowUpRight, ChevronRight, GitBranch } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
    <Dialog
      open={open}
      onOpenChange={(visible) => {
        setOpen(visible);
        setQuery("");
      }}
    >
      <DialogTrigger
        render={
          <Button variant={connected ? "outline" : "default"} size="sm" />
        }
      >
        {connected ? "Switch repository" : "Select repository"}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogTitle>Select repository</DialogTitle>
        <DialogDescription>
          Choose the codebase that serves this website. Pedicule checks the
          default branch without editing files.
        </DialogDescription>
        <Input
          aria-label="Search repositories"
          placeholder="Search repositories"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="grid max-h-[45dvh] min-w-0 gap-1 overflow-y-auto">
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
        </div>
      </DialogContent>
    </Dialog>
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
    Framework: report.framework,
    "Package manager": report.packageManager,
    Layout: report.layout,
    "Website folder": report.root,
    "Article format": report.format,
    "Article folder": report.directory ?? "None detected",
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
        <Dialog>
          <DialogTrigger
            render={<Button variant="ghost" size="sm" className="ml-auto" />}
          >
            View analysis <ChevronRight />
          </DialogTrigger>
          <DialogContent className="max-h-[85dvh] grid-cols-1 grid-rows-[auto_auto_minmax(0,1fr)] sm:max-w-lg">
            <DialogTitle>Repository analysis</DialogTitle>
            <DialogDescription className="wrap-anywhere">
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
            </DialogDescription>
            <dl className="divide-y overflow-y-auto text-[13px]">
              {Object.entries(fields).map(([label, value]) => (
                <div
                  key={label}
                  className="grid gap-1 py-2 sm:grid-cols-[9rem_minmax(0,1fr)]"
                >
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="wrap-anywhere">{value}</dd>
                </div>
              ))}
            </dl>
          </DialogContent>
        </Dialog>
      </div>
      <p className="text-muted-foreground">{report.reason}</p>
    </div>
  );
}
