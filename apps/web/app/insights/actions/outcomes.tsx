"use client";

import type { TrackedAction } from "@repo/contracts";
import { ChartNoAxesCombined } from "lucide-react";
import Link from "next/link";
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
} from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { Outside } from "../sources/common";
import { Comparison } from "./comparison";

function localDate(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZone,
    timeZoneName: "shortOffset",
  }).format(new Date(iso));
}

function Choose({
  label,
  options,
  index,
  choose,
}: {
  label: string;
  options: string[];
  index: number;
  choose: (n: number) => void;
}) {
  if (options.length <= 1)
    return (
      <p className="text-[13px]">
        {label} · {options[0]}
      </p>
    );
  const items = options.map((text, i) => ({ value: String(i), label: text }));
  return (
    <Select
      items={items}
      value={String(index)}
      onValueChange={(value) => choose(Number(value))}
    >
      <SelectTrigger aria-label={label} className="w-full min-w-0">
        <SelectValue className="min-w-0 truncate" />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            <span className="whitespace-normal wrap-anywhere">
              {item.label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Outcomes({
  action,
  scope,
}: {
  action: TrackedAction;
  scope: string;
}) {
  const { deployments, timeZone } = action;
  const heading = useRef<HTMLHeadingElement>(null);
  const [version, setVersion] = useState(0);
  const [index, setIndex] = useState(0);
  const deployment = deployments[version]!;
  const {
    url,
    readings,
    verifiedAt,
    confirmation,
    beforeId,
    afterId,
    startedAt,
    endedAt,
  } = deployment;
  const reading = readings[index];
  const href =
    "/sources?" + scope + "&article=" + encodeURIComponent(url) + "&versionId=";
  const label = deployments.some((d) => d.readings.length)
    ? "View outcome"
    : "View deployment";
  return (
    <DetailSheet>
      <SheetTrigger render={<Button variant="secondary" size="sm" />}>
        <ChartNoAxesCombined /> {label}
      </SheetTrigger>
      <DetailContent initialFocus={heading}>
        <DetailHeader>
          <SheetTitle ref={heading} tabIndex={-1}>
            Deployment history
          </SheetTitle>
        </DetailHeader>
        <DetailBody>
          <SheetDescription>{action.proposal.title}</SheetDescription>
          <div className="grid gap-2">
            <Choose
              label="Deployment"
              index={version}
              choose={(n) => {
                setVersion(n);
                setIndex(0);
              }}
              options={deployments.map(
                (d) =>
                  (d.rollback
                    ? "Rollback"
                    : d.newPage
                      ? "New page"
                      : "Published") +
                  " · " +
                  localDate(d.publishedAt, timeZone),
              )}
            />
            <Outside href={url} />
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
              <span>Verified {localDate(verifiedAt, timeZone)}</span>
              {beforeId && (
                <Link
                  className="text-chart-1 hover:underline"
                  prefetch={false}
                  href={href + beforeId}
                  target="_blank"
                  rel="noopener"
                >
                  Before version
                </Link>
              )}
              <Link
                className="text-chart-1 hover:underline"
                prefetch={false}
                href={href + afterId}
                target="_blank"
                rel="noopener"
              >
                After version
              </Link>
            </div>
            {confirmation && <p>Publisher confirmation · {confirmation}</p>}
            {startedAt && (
              <p className="text-[13px] text-muted-foreground">
                Tracking started {localDate(startedAt, timeZone)}
                {endedAt && " · Ended " + localDate(endedAt, timeZone)}
              </p>
            )}
          </div>
          {reading ? (
            <>
              <Choose
                label="Reading"
                index={index}
                choose={setIndex}
                options={readings.map(
                  (r, i) =>
                    "Reading " +
                    (readings.length - i) +
                    " · " +
                    localDate(r.observedAt, timeZone),
                )}
              />
              <Comparison reading={reading} timeZone={timeZone} />
            </>
          ) : (
            <p className="text-muted-foreground">
              No readings for this deployment.
            </p>
          )}
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}
