"use client";

import type { Metric, ReportGroup } from "@repo/contracts";
import { CalendarDays, ChartLine } from "lucide-react";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { channels, percent, periodName } from "./links";
import css from "./trend.module.css";

const labels = {
  mentionRate: "Mention rate",
  recommendationAmongAnswers: "Recommendation rate",
  averageRank: "Average rank",
  ownedPage: "Citation rate",
  positive: "Sentiment",
};
const descriptions = {
  mentionRate: "Share of eligible answers that mention your brand.",
  recommendationAmongAnswers:
    "Share of eligible answers with a confirmed recommendation.",
  averageRank: "Average position when your brand appears in a ranked list.",
  ownedPage: "Share of answers with citation data that cite your website.",
  positive:
    "Share of answers that describe your brand positively, excluding unknown sentiment.",
};
const missing = {
  mentionRate: "No eligible answers",
  recommendationAmongAnswers: "No eligible answers",
  averageRank: "No ranked mentions",
  ownedPage: "No citation data",
  positive: "No classified mentions",
};
const colors = {
  app: "var(--chart-2)",
  api: "var(--chart-3)",
  router: "var(--chart-1)",
};
type Measure = keyof typeof labels;
export type Daily = Record<Measure, Metric> & {
  day: string;
  assistant?: string;
  channel: ReportGroup["channel"];
  judgmentCoverage: Metric;
};
type Props = { rows: Daily[]; from: string; to: string };
const dayNumber = (iso: string) => Date.parse(iso) / 86400000;
const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

function reading(row: Daily, measure: Measure) {
  const { value, numerator, denominator } = row[measure];
  const recommendation = measure === "recommendationAmongAnswers";
  if (recommendation && row.judgmentCoverage.value === 0)
    return {
      value: null,
      detail: row.positive.denominator ? "No clear advice" : "Not assessed",
    };
  if (value === null) return { value, detail: missing[measure] };
  if (measure === "averageRank")
    return { value, detail: denominator + " ranked" };
  const partial =
    recommendation &&
    row.judgmentCoverage.numerator < row.judgmentCoverage.denominator;
  return {
    value,
    detail: numerator + " of " + denominator + (partial ? " · Partial" : ""),
  };
}

export function VisibilityTrend({ rows, from, to }: Props) {
  const [measure, select] = useState<Measure>("mentionRate");
  const measured = rows.filter((row) => reading(row, measure).value !== null);
  const days = measured.length ? measured : rows;
  const firstDay = days[0]?.day === days.at(-1)?.day ? days[0]?.day : undefined;
  return (
    <section className={css.trend} aria-label="Visibility trend">
      <div role="group" aria-label="Trend metric" className={css.controls}>
        {(Object.keys(labels) as Measure[]).map((key) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={measure === key}
            onClick={() => select(key)}
          >
            {labels[key]}
          </Button>
        ))}
      </div>
      <div className={css.header}>
        <div>
          <h2>
            {measure === "positive" ? "Positive sentiment" : labels[measure]}
            {!firstDay && " over time"}
          </h2>
          <p>{descriptions[measure]}</p>
        </div>
        {firstDay && (
          <span>
            <CalendarDays size={15} />
            {periodName(firstDay, firstDay)} · 1 day
          </span>
        )}
      </div>
      {firstDay ? (
        <DaySummary
          measure={measure}
          rows={rows.filter((row) => row.day === firstDay)}
        />
      ) : (
        <Plot key={measure} measure={measure} rows={rows} from={from} to={to} />
      )}
    </section>
  );
}

function DaySummary({ measure, rows }: { measure: Measure; rows: Daily[] }) {
  const rank = measure === "averageRank";
  return (
    <dl className={css.samples}>
      {rows.map((row) => {
        const { channel, assistant } = row;
        const { value, detail } = reading(row, measure);
        return (
          <div key={channel + ":" + assistant} className={css.sample}>
            <dt>
              <span
                className={css.marker}
                style={{ background: colors[channel] }}
              />
              {assistant ?? channels[channel]}
              {assistant && (
                <span className={css.channel}>{channels[channel]}</span>
              )}
            </dt>
            <dd>
              <strong>
                {rank && value !== null
                  ? "#" + Number(value.toFixed(2))
                  : percent(value)}
              </strong>
              <span>{detail}</span>
            </dd>
            {!rank && value !== null && (
              <dd aria-hidden className={css.track}>
                <div
                  style={{
                    width: value * 100 + "%",
                    background: colors[channel],
                  }}
                />
              </dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}

function Plot({ rows, from, to, measure }: Props & { measure: Measure }) {
  const [cursor, setCursor] = useState<number | null>(null);
  const rank = measure === "averageRank";
  const points = rows.flatMap((row) => {
    const { day, channel } = row;
    const { value, detail: sample } = reading(row, measure);
    if (value === null) return [];
    const label = rank ? "#" + Number(value.toFixed(2)) : percent(value);
    const detail = label + " (" + sample + ")";
    return [{ day, channel, value, detail, date: dayNumber(day) }];
  });

  if (!points.length)
    return (
      <div className={css.empty}>
        <ChartLine size={20} />
        {measure === "recommendationAmongAnswers" &&
        rows.some((row) => row.judgmentCoverage.value === 0)
          ? "No confirmed advice for or against the brand in this period."
          : "No eligible data for " +
            labels[measure].toLowerCase() +
            " in this period."}
      </div>
    );

  const overlaps = new Map<string, number>();
  for (const p of points) {
    const key = p.day + ":" + p.value;
    overlaps.set(key, (overlaps.get(key) ?? 0) + 1);
  }

  const dates = Array.from(new Set(points.map((p) => p.date)));
  const series = Array.from(new Set(points.map((p) => p.channel)));
  const start = dayNumber(from);
  const span = dayNumber(to) - start;
  const ticks = Math.min(span, 4);
  const step = rank
    ? Math.max(1, Math.ceil((Math.max(...points.map((p) => p.value)) - 1) / 4))
    : 0.25;
  const x = (date: number) => (span ? ((date - start) / span) * 100 : 50) + "%";
  const y = (value: number) =>
    (rank ? (value - 1) / (step * 4) : 1 - value) * 100 + "%";
  const last = dates.length - 1;
  const active = Math.min(cursor ?? last, last);
  const selected = points.filter((p) => p.date === dates[active]);
  const { day } = selected[0]!;
  const heading = periodName(day, day);
  const left = x(dates[active]!);

  function inspect(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const target = start + (span * (event.clientX - rect.left)) / rect.width;
    setCursor(
      dates.reduce(
        (best, d, i) =>
          Math.abs(target - d) < Math.abs(target - dates[best]!) ? i : best,
        0,
      ),
    );
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    switch (event.key) {
      case "Home":
        setCursor(0);
        break;
      case "End":
        setCursor(last);
        break;
      case "ArrowLeft":
      case "ArrowDown":
        setCursor(Math.max(0, active - 1));
        break;
      case "ArrowRight":
      case "ArrowUp":
        setCursor(Math.min(last, active + 1));
        break;
      case "Escape":
        setCursor(null);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <>
      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-neutral-300">
        {series.map((channel) => (
          <span key={channel} className="flex items-center gap-2">
            <span
              className="h-0.5 w-4 rounded"
              style={{ background: colors[channel] }}
            />
            {channels[channel]}
          </span>
        ))}
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={labels[measure] + " by date"}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={active}
        aria-valuetext={[
          heading,
          ...selected.map((p) => channels[p.channel] + " " + p.detail),
        ].join(", ")}
        className={css.plot}
        onPointerMove={inspect}
        onPointerDown={inspect}
        onPointerLeave={() => setCursor(null)}
        onFocus={() => setCursor((index) => index ?? last)}
        onBlur={() => setCursor(null)}
        onKeyDown={navigate}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            aria-hidden
            key={i}
            className={css.rule}
            style={{ top: i * 25 + "%" }}
          >
            <span>{rank ? "#" + (i * step + 1) : 100 - i * 25 + "%"}</span>
          </div>
        ))}
        <div className={css.axis} aria-hidden>
          {Array.from({ length: ticks + 1 }, (_, i) => {
            const date = start + (ticks ? Math.round((span * i) / ticks) : 0);
            const offset = x(date);
            const shift =
              ticks && i === 0 ? "0%" : ticks && i === ticks ? "100%" : "50%";
            return (
              <span
                key={date}
                style={{
                  left: offset,
                  transform: "translateX(-" + shift + ")",
                }}
              >
                {shortDate.format(date * 86400000)}
              </span>
            );
          })}
        </div>
        <svg aria-hidden width="100%" height="100%" className={css.lines}>
          {series.map((channel) => {
            const samples = points.filter((p) => p.channel === channel);
            return (
              <g key={channel} fill={colors[channel]} stroke={colors[channel]}>
                {samples.map(({ day, date, value }, i) => {
                  const previous = samples[i - 1];
                  const key = day + ":" + value;
                  const inner = overlaps.get(key)! - 1;
                  overlaps.set(key, inner);
                  return (
                    <g key={day}>
                      {previous && date === previous.date + 1 && (
                        <line
                          x1={x(previous.date)}
                          y1={y(previous.value)}
                          x2={x(date)}
                          y2={y(value)}
                          strokeWidth="2"
                        />
                      )}
                      <circle
                        cx={x(date)}
                        cy={y(value)}
                        r={
                          (cursor !== null && date === dates[active] ? 5 : 3) +
                          inner * 2
                        }
                      />
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
        {cursor !== null && (
          <div aria-hidden className={css.guide} style={{ left }}>
            <div
              className={css.tooltip}
              style={{ transform: "translateX(-" + left + ")" }}
            >
              <strong>{heading}</strong>
              {selected.map((p) => (
                <div key={p.channel} className="flex justify-between gap-4">
                  <span style={{ color: colors[p.channel] }}>
                    {channels[p.channel]}
                  </span>
                  {p.detail}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
