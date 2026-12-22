"use client";

import { useState } from "react";
import styles from "./landing.module.css";

const platforms = ["ChatGPT", "Perplexity", "Gemini"] as const;

type DailyRates = readonly [number, number, number];

const sample = {
  Mentions: [
    [44, 36, 28],
    [49, 38, 30],
    [47, 37, 27],
    [50, 43, 33],
    [55, 49, 40],
    [53, 47, 38],
    [49, 41, 36],
    [51, 48, 39],
    [60, 51, 42],
    [61, 53, 45],
    [63, 55, 44],
    [56, 47, 41],
    [55, 46, 37],
    [60, 51, 39],
    [64, 56, 45],
    [70, 59, 51],
    [67, 58, 49],
    [72, 64, 56],
    [75, 69, 60],
    [73, 65, 57],
    [69, 61, 50],
    [65, 56, 50],
    [68, 60, 52],
    [75, 68, 55],
    [77, 71, 62],
    [75, 67, 59],
    [70, 62, 57],
    [77, 68, 59],
    [81, 71, 64],
    [80, 68, 59],
    [84, 73, 65],
  ],
  Citations: [
    [24, 31, 17],
    [27, 37, 20],
    [31, 40, 22],
    [29, 35, 20],
    [32, 44, 23],
    [37, 51, 29],
    [36, 45, 24],
    [30, 39, 21],
    [32, 40, 24],
    [29, 33, 19],
    [27, 39, 24],
    [34, 49, 25],
    [38, 51, 31],
    [43, 54, 32],
    [40, 49, 28],
    [37, 48, 26],
    [42, 52, 32],
    [46, 61, 37],
    [45, 57, 33],
    [41, 54, 31],
    [47, 63, 37],
    [50, 67, 42],
    [49, 64, 40],
    [43, 55, 34],
    [42, 54, 30],
    [44, 52, 33],
    [45, 59, 37],
    [52, 62, 42],
    [53, 67, 48],
    [56, 72, 49],
    [51, 66, 45],
  ],
} as const satisfies Record<string, readonly DailyRates[]>;

type Metric = keyof typeof sample;

function PlatformIcon({ platform }: { platform: (typeof platforms)[number] }) {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      {platform === "ChatGPT" && (
        <g stroke="#1d2826" strokeWidth="1.8" strokeLinejoin="round">
          {Array.from({ length: 6 }, (_, i) => (
            <path
              key={i}
              transform={`rotate(${60 * i} 12 12)`}
              d="M6.35 6.9a5.72 5.72 0 0 1 10.82-2.68M6.35 6.9v5.1l5.65 3.26"
            />
          ))}
        </g>
      )}
      {platform === "Perplexity" && (
        <path
          stroke="#168589"
          strokeWidth="1.6"
          strokeLinejoin="round"
          d="M12 1v22M12 8 5.5 2v6m13 0V2L12 8m-10 0h20v9h-3.5m-13 0H2V8M12 8l6.5 6v8L12 16l-6.5 6v-8Z"
        />
      )}
      {platform === "Gemini" && (
        <>
          <linearGradient id="gemini" x1="0" x2=".85" y1=".9" y2="0">
            <stop stopColor="#77c1ff" />
            <stop offset=".5" stopColor="#4085f6" />
            <stop offset=".8" stopColor="#9f7df3" />
            <stop offset="1" stopColor="#ec91b9" />
          </linearGradient>
          <path
            fill="url(#gemini)"
            d="M12 0Q13 11 24 12 13 13 12 24 11 13 0 12 11 11 12 0"
          />
        </>
      )}
    </svg>
  );
}

function average([chatGPT, perplexity, gemini]: DailyRates) {
  return (chatGPT + perplexity + gemini) / platforms.length;
}

function Trend({
  rates,
  day,
  onChange,
}: {
  rates: readonly DailyRates[];
  day: number;
  onChange: (day: number) => void;
}) {
  const points = rates.map(average);
  const last = points.length - 1;
  const line = points.reduce((path, rate, i) => {
    if (i === 0) return `M0 ${80 - rate}`;
    const x = (i - 0.5) * 20;
    return `${path} C${x} ${80 - points[i - 1]!} ${x} ${80 - rate} ${i * 20} ${80 - rate}`;
  }, "");

  return (
    <div className={styles.chart}>
      {[80, 60, 40, 20, 0].map((tick) => (
        <div key={tick} className={styles.guideLine}>
          <span>{tick}%</span>
        </div>
      ))}
      <svg
        viewBox={`0 0 ${last * 20} 80`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <linearGradient id="area" x2="0" y2="1">
          <stop stopColor="#30c986" stopOpacity=".33" />
          <stop offset="1" stopColor="#30c986" stopOpacity=".01" />
        </linearGradient>
        <path d={`${line} V80 H0Z`} fill="url(#area)" />
        <path
          d={line}
          stroke="#0ba36a"
          strokeWidth="2.5"
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
      </svg>
      <span
        className={styles.marker}
        style={{
          left: `${(day / last) * 100}%`,
          height: `${(points[day]! / 80) * 100}%`,
        }}
      />
      <input
        type="range"
        aria-label="Compare platforms by date"
        aria-valuetext={`May ${day + 1}, ${points[day]}%`}
        min={0}
        max={last}
        value={day}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
      />
      <div className={styles.dates}>
        {[1, 7, 13, 19, 25, 31].map((date) => (
          <span key={date}>May {date}</span>
        ))}
      </div>
    </div>
  );
}

export function VisibilityDemo() {
  const [metric, setMetric] = useState<Metric>("Mentions");
  const [day, setDay] = useState(sample.Mentions.length - 1);
  const rates = sample[metric];
  const today = rates[day]!;
  const value = average(today);
  const change = value - average(rates[0]);

  return (
    <section className={styles.demo} id="demo" aria-labelledby="report">
      <div className={styles.toolbar}>
        <h2 id="report">
          <svg
            width="21"
            height="21"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 20v-6m5 6V8m5 12v-9m5 9V4" />
          </svg>
          Visibility overview
        </h2>
        <span className={styles.sample}>Sample data</span>
        <div className={styles.metrics}>
          {(["Mentions", "Citations"] as const).map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={metric === name}
              onClick={() => setMetric(name)}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path
                  d={
                    name === "Mentions"
                      ? "M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H9l-6 4zM7 8h10M7 12h6"
                      : "m9 15 6-6M7 12l-2 2a4.25 4.25 0 0 0 6 6l3-3m-4-10 3-3a4.25 4.25 0 0 1 6 6l-2 2"
                  }
                />
              </svg>
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.report}>
        <div className={styles.trend}>
          <h3>
            {metric === "Mentions"
              ? "Brand mention rate"
              : "Website citation rate"}
          </h3>
          <div className={styles.rate} aria-live="polite">
            <strong>{value}%</strong>
            {day > 0 && (
              <>
                <span className={styles.delta}>↗ {change} pts</span>
                <span>since May 1</span>
              </>
            )}
          </div>
          <Trend rates={rates} day={day} onChange={setDay} />
        </div>
        <div className={styles.platforms}>
          <h3>
            By platform <span>May {day + 1}</span>
          </h3>
          {platforms.map((name, i) => (
            <div key={name} className={styles.platform}>
              <PlatformIcon platform={name} />
              {name}
              <strong>{today[i]}%</strong>
              <div className={styles.meter}>
                <div style={{ width: `${today[i]}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
