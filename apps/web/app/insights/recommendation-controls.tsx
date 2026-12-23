"use client";

import type {
  Finding,
  InsightEvidence,
  InsightReport,
  InsightReview,
  Proposal,
} from "@repo/contracts";
import {
  ArrowUpRight,
  ChevronRight,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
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
  SheetFooter,
} from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useMutation } from "../dashboard/mutation";
import { useRefresh } from "../dashboard/refresh";
import { periodName } from "./links";
import { Outside } from "./sources/common";

type Props = {
  item: Proposal;
  choices: { id: string; title: string }[];
  linked: boolean;
  endpoint: string | null;
  tab: "review" | "actions" | "history";
  scope: string;
  timeZone: string;
};

export function RefreshInsights({
  endpoint,
  canManage,
  state,
}: {
  endpoint: string;
  canManage: boolean;
  state: InsightReport["state"];
}) {
  const { run, pending, error } = useMutation();
  const router = useRouter();
  useRefresh(state === "pending" && !pending, 4000);
  return (
    <div className="grid gap-1">
      {canManage && (
        <Button
          variant="outline"
          disabled={pending}
          title="Analyze saved answers and imports without new AI requests"
          onClick={() =>
            run(async (send) => {
              await send(endpoint + "/refresh", "POST", {});
              router.refresh();
            })
          }
        >
          <RefreshCw
            aria-hidden
            className={pending ? "motion-safe:animate-spin" : ""}
          />
          {pending
            ? "Analyzing…"
            : state === "failed"
              ? "Retry analysis"
              : "Refresh insights"}
        </Button>
      )}
      {state === "pending" && (
        <p role="status" className="text-xs text-muted-foreground">
          Analysis pending
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function reference(
  source: InsightEvidence,
  finding: Finding,
  { item, scope, tab, timeZone }: Props,
) {
  const params = new URLSearchParams(scope);
  params.set("cohort", "all");
  params.set("timeZone", timeZone);
  params.set("from", finding.from);
  params.set("to", finding.to);
  if (source.promptId && (source.observationId || source.kind === "question")) {
    params.set("origin", "insights");
    params.set("proposal", item.id);
    if (tab !== "review") params.set(tab, "1");
    params.set("promptIdDetail", source.promptId);
    if (source.observationId) {
      params.set("from", source.date);
      params.set("to", source.date);
      params.set("observationId", source.observationId);
    }
    return "/prompts?" + params;
  }
  if (
    source.kind === "keyword" ||
    (source.kind === "search" && finding.rule === "seo_content")
  ) {
    const content = new URLSearchParams(scope);
    content.set("view", source.kind === "keyword" ? "keywords" : "search");
    if (source.market && source.kind === "keyword")
      content.set("country", source.market);
    return "/content?" + content;
  }
  if (source.kind === "page" && source.url) {
    params.set("article", source.url);
    if (source.versionId) params.set("versionId", source.versionId);
    if (source.snapshotId) params.set("snapshotId", source.snapshotId);
    return "/sources?" + params;
  }
  if (["search", "analytics", "traffic"].includes(source.kind)) {
    params.set("view", "traffic");
    return "/sources?" + params;
  }
  if (source.kind === "claim") {
    params.set("tab", "facts");
    return "/competitors?" + params;
  }
  return null;
}

function Evidence({ finding, context }: { finding: Finding; context: Props }) {
  const [limit, setLimit] = useState(5);
  const { evidence, missing, from, to } = finding;
  return (
    <section className="grid min-w-0 gap-3 border-t pt-4">
      <div>
        {context.item.title !== finding.title && <h3>{finding.title}</h3>}
        <p className="text-xs text-muted-foreground">
          {periodName(from, to)} · {finding.rule.replaceAll("_", " ")} v
          {finding.version}
        </p>
      </div>
      <p>{finding.reason}</p>
      {!!missing.length && (
        <p className="text-chart-4">Still needed · {missing.join(" · ")}</p>
      )}
      <p>
        <strong>Next step</strong> · {finding.verification}
      </p>
      {!!evidence.length && (
        <div>
          <h3>Evidence ({evidence.length})</h3>
          <ol className="divide-y">
            {evidence.slice(0, limit).map((source, index) => {
              const href = reference(source, finding, context);
              return (
                <li className="grid gap-0.5 py-2 text-[13px]" key={index}>
                  <p className="text-xs text-muted-foreground">
                    {source.date}
                    {source.market && " · " + source.market}
                    {source.revision !== undefined &&
                      " · Question v" + source.revision}
                    {source.analysisRevision !== undefined &&
                      " · Analysis v" + source.analysisRevision}
                  </p>
                  {href ? (
                    <Link
                      prefetch={false}
                      href={href}
                      className="text-chart-1 hover:underline"
                    >
                      {source.label}{" "}
                      <ArrowUpRight aria-hidden size={14} className="inline" />
                    </Link>
                  ) : (
                    <span>{source.label}</span>
                  )}
                  {source.url && <Outside href={source.url} />}
                </li>
              );
            })}
          </ol>
          {limit < evidence.length && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setLimit(limit + 20)}
            >
              Show more evidence
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function showEvidence(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("proposal", id);
  else url.searchParams.delete("proposal");
  window.history.replaceState(null, "", url);
}

function Review({
  item,
  tab,
  choices,
  linked,
  endpoint,
}: Props & { endpoint: string }) {
  const { run, pending, error } = useMutation();
  const router = useRouter();
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const alternatives = choices.filter((choice) => choice.id !== item.id);
  function review(action: InsightReview["action"]) {
    run(async (send) => {
      await send(endpoint + "/" + item.id + "/review", "POST", {
        revision: item.revision,
        action,
        ...(action === "duplicate" && duplicate
          ? { duplicateOf: duplicate }
          : {}),
      });
      if (
        new URLSearchParams(window.location.search).get("proposal") === item.id
      )
        showEvidence(null);
      router.refresh();
    });
  }
  return (
    <SheetFooter className="shrink-0 border-t px-5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-7">
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {duplicate !== null && (
        <Select
          items={alternatives.map(({ id, title }) => ({
            value: id,
            label: title,
          }))}
          value={duplicate || null}
          onValueChange={(value) => setDuplicate(value)}
        >
          <SelectTrigger
            aria-label="Original insight"
            className="w-full min-w-0"
          >
            <SelectValue placeholder="Select the original insight" />
          </SelectTrigger>
          <SelectContent>
            {alternatives.map(({ id, title }) => (
              <SelectItem
                key={id}
                value={id}
                className="whitespace-normal wrap-anywhere"
              >
                {title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {pending && (
          <LoaderCircle
            className="motion-safe:animate-spin"
            size={15}
            aria-label="Saving"
          />
        )}
        {tab === "history" ? (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => review("reopen")}
          >
            Reopen
          </Button>
        ) : duplicate !== null ? (
          <>
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() => setDuplicate(null)}
            >
              Cancel
            </Button>
            <Button
              disabled={pending || !duplicate}
              onClick={() => review("duplicate")}
            >
              Confirm duplicate
            </Button>
          </>
        ) : (
          <>
            {!linked && !!alternatives.length && (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() => setDuplicate("")}
              >
                Mark duplicate
              </Button>
            )}
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => review("dismiss")}
            >
              Dismiss
            </Button>
          </>
        )}
      </div>
    </SheetFooter>
  );
}

export function EvidenceSheet(props: Props) {
  const { item, endpoint, choices } = props;
  const open = useSearchParams().get("proposal") === item.id;
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <DetailSheet
      open={open}
      onOpenChange={(visible) => showEvidence(visible ? item.id : null)}
    >
      <SheetTrigger render={<Button size="sm" variant="secondary" />}>
        View evidence <ChevronRight aria-hidden />
      </SheetTrigger>
      <DetailContent initialFocus={heading}>
        <DetailHeader>
          <SheetTitle
            ref={heading}
            tabIndex={-1}
            className="max-h-[30dvh] overflow-y-auto"
          >
            {item.title}
          </SheetTitle>
        </DetailHeader>
        <DetailBody>
          <SheetDescription>
            {item.level === "action" && "Priority " + item.priority + "/100 · "}
            {item.reasons.join(" · ")}
          </SheetDescription>
          {item.duplicateOf && (
            <p>
              Duplicate of{" "}
              {choices.find((choice) => choice.id === item.duplicateOf)
                ?.title ?? "an earlier insight"}
            </p>
          )}
          {item.findings.map((finding, index) => (
            <Evidence key={index} finding={finding} context={props} />
          ))}
        </DetailBody>
        {endpoint && <Review {...props} endpoint={endpoint} />}
      </DetailContent>
    </DetailSheet>
  );
}
