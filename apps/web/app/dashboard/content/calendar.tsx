import type { ContentDashboard, ContentItem } from "@repo/contracts";
import { Check, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { dateLabel } from "../search/performance";

export const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const day = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const monday = (d: Date) => +d - ((d.getUTCDay() + 6) % 7) * day;

type Props = {
  data: ContentDashboard;
  inspect: (item: ContentItem) => void;
  month: boolean;
};

function entries({ items, schedule }: ContentDashboard) {
  const days = new Map<string, ContentItem[]>();
  for (const item of items) {
    const at = item.startedAt ?? item.expectedAt;
    if (!at) continue;
    const date = at.slice(0, 10);
    days.set(date, [...(days.get(date) ?? []), item]);
  }
  for (const at of schedule.open) {
    const date = at.slice(0, 10);
    if (!days.has(date)) days.set(date, []);
  }
  return days;
}

export function Calendar({ data, inspect, month }: Props) {
  const [offset, shift] = useState(0);
  const now = new Date();
  const today = iso(+now);
  const year = now.getUTCFullYear();
  const index = now.getUTCMonth() + offset;
  const first = new Date(Date.UTC(year, index, 1));
  const start = month ? monday(first) : monday(new Date(today));
  const length = month
    ? Math.ceil((Date.UTC(year, index + 1, 1) - start) / (day * 7)) * 7
    : 7;
  const dates = Array.from({ length }, (_, i) => iso(start + day * i));
  const title = month
    ? first.toLocaleString("en", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "This week";
  const { schedule, nextId } = data;
  const booked = entries(data);
  const queue = data.items.filter((row) => row.status === "approved");
  const days = [...booked.keys(), today].sort();
  return (
    <Card className="gap-3 px-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm" aria-live="polite">
          {title}
        </h2>
        {month ? (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              disabled={!offset}
              onClick={() => shift(0)}
            >
              Today
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Previous month"
              disabled={days[0]! >= iso(+first)}
              onClick={() => shift(offset - 1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Next month"
              disabled={days.at(-1)! < iso(Date.UTC(year, index + 1, 1))}
              onClick={() => shift(offset + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">
            {schedule.usedThisWeek} of {schedule.quota} started · UTC
          </span>
        )}
      </div>
      <ol
        aria-label={title + " in UTC"}
        className="grid grid-cols-7 gap-1 sm:gap-2"
      >
        {dates.map((date, i) => {
          const ideas = booked.get(date);
          const quiet = schedule.quietDays.includes((i + 1) % 7);
          const current = date === today;
          const outside = month && date.slice(0, 7) !== iso(+first).slice(0, 7);
          return (
            <li
              key={date}
              aria-current={current ? "date" : undefined}
              className="min-w-0"
            >
              {i < 7 && (
                <p className="mb-1.5 text-center text-xs text-muted-foreground">
                  {weekdays[i]}
                </p>
              )}
              <div
                className={cn(
                  "relative flex flex-col items-stretch gap-1 rounded-md border border-transparent px-0.5 py-1.5 text-center text-xs",
                  month ? "min-h-16 sm:min-h-24" : "min-h-14",
                  quiet ? "bg-muted/30 text-muted-foreground" : "bg-muted",
                  outside && "opacity-45",
                  current && "border-chart-1/60 bg-chart-1/5 text-chart-1",
                )}
              >
                <time dateTime={date} aria-label={dateLabel(date)}>
                  {Number(date.slice(-2))}
                </time>
                {ideas?.map((item) => (
                  <Button
                    key={item.id}
                    title={item.title}
                    aria-label={dateLabel(date) + " · " + item.title}
                    variant="ghost"
                    size="xs"
                    onClick={() => inspect(item)}
                    className={cn(
                      "h-auto min-h-5 w-full min-w-0 gap-1 px-1 py-0.5 text-xs",
                      item.startedAt
                        ? "bg-chart-3/10 text-chart-3"
                        : item.id === nextId
                          ? "bg-chart-1/15 text-chart-1"
                          : "bg-chart-2/10 text-chart-2",
                    )}
                  >
                    {item.startedAt ? (
                      <Check />
                    ) : (
                      <span className="sm:hidden">
                        {queue.indexOf(item) + 1}
                      </span>
                    )}
                    <span className="hidden truncate sm:block">
                      {item.title}
                    </span>
                  </Button>
                ))}
                {ideas?.length === 0 && (
                  <span
                    title="Open for research"
                    className="flex min-h-5 items-center justify-center gap-1 text-muted-foreground"
                  >
                    <Search className="size-3" />
                    <span className="max-sm:sr-only">Open</span>
                  </span>
                )}
                {!ideas && quiet && (
                  <span className="text-[11px] max-sm:sr-only">Quiet</span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {month && (
        <p className="text-xs text-muted-foreground">
          Projected starts in UTC. Open dates have no assigned topic. Select a
          topic to view details.
        </p>
      )}
    </Card>
  );
}
