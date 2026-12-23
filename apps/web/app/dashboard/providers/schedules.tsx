import { volumePreview, type Schedule, type Occurrence } from "@repo/contracts";
import Link from "next/link";
import { useState } from "react";
import { useRefresh } from "../refresh";
import type { Actions } from ".";
import { frequency } from "./recurrence";
import { localDate, usd } from "./format";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./providers.module.css";

const inputs = [
  ["questions", "Questions", 1, 1000],
  ["markets", "Markets", 1, 8],
  ["apps", "Weekly apps", 0, 4],
  ["appRepeats", "Repeats per app", 1, 13],
  ["apis", "Daily APIs", 0, 4],
  ["apiRepeats", "Repeats per API", 1, 13],
] as const;

function Volume() {
  const [values, setValues] = useState({
    questions: "20",
    markets: "1",
    apps: "3",
    appRepeats: "13",
    apis: "1",
    apiRepeats: "1",
  });
  const invalid = inputs.find(([key, , min, max]) => {
    const value = Number(values[key]);
    return (
      !values[key] || !Number.isInteger(value) || value < min || value > max
    );
  });
  function total(
    targets: string,
    repeats: string,
    cadence: "weekly" | "daily",
  ) {
    return invalid
      ? 0
      : volumePreview(
          [
            {
              questions: Number(values.questions),
              markets: Number(values.markets),
              targets: Number(targets),
              repeats: Number(repeats),
              cadence,
            },
          ],
          4,
        );
  }
  const weekly = total(values.apps, values.appRepeats, "weekly");
  const daily = total(values.apis, values.apiRepeats, "daily");
  return (
    <details className={styles.card}>
      <summary>Preview four weeks</summary>
      <div className={styles.stack}>
        <p>
          This calculator estimates volume across two schedules. It includes
          unavailable targets and creates no requests or reservations.
        </p>
        <div className={styles.grid}>
          {inputs.map(([key, name, min, max]) => (
            <label key={name}>
              {name}
              <input
                type="number"
                min={min}
                max={max}
                value={values[key]}
                required
                onChange={(e) =>
                  setValues({ ...values, [key]: e.target.value })
                }
              />
            </label>
          ))}
        </div>
        {!invalid ? (
          <div aria-live="polite" className={styles.inset}>
            <strong className={css.total}>
              {(weekly + daily).toLocaleString("en")} requests
            </strong>
            <p>
              {weekly.toLocaleString("en")} app observations across 4 weekly
              runs · {daily.toLocaleString("en")} API requests across 28 daily
              runs
            </p>
          </div>
        ) : (
          <p role="alert">
            {invalid[1]} must be a whole number from {invalid[2]} to{" "}
            {invalid[3]}.
          </p>
        )}
      </div>
    </details>
  );
}

const labels = {
  started: "Started",
  late: "Late",
  missed: "Missed",
  blocked: "Blocked",
};

function ScheduleRow({
  item,
  zone,
  back,
}: {
  item: Occurrence;
  zone: string;
  back: string;
}) {
  const result = item.progress;
  return (
    <li className={styles.record}>
      <div className={ui.row}>
        <div className={styles.info}>
          <span>
            Due {localDate(item.dueAt, zone)} · {labels[item.status]}
          </span>
          {item.startedAt && (
            <span>Started {localDate(item.startedAt, zone)}</span>
          )}
          {item.reason && <span>{item.reason.replaceAll("_", " ")}</span>}
          {result && (
            <span>
              {result.pending
                ? "In progress"
                : result.partial
                  ? "Partial"
                  : "Complete"}
              {" · "}
              {result.answered} answered · {result.noOverview} no Overview ·{" "}
              {result.pending} pending · {usd(result.spentMicros)} recorded
            </span>
          )}
        </div>
        {item.checkId && (
          <Link
            className={ui.secondary}
            href={back + "&view=checks&check=" + item.checkId}
            prefetch={false}
          >
            Open check
          </Link>
        )}
      </div>
    </li>
  );
}

export function Schedules({
  schedules,
  enabled,
  actions,
  back,
  plan,
}: {
  schedules: Schedule[];
  enabled: boolean;
  actions: Actions;
  back: string;
  plan: () => void;
}) {
  const pending = schedules.some((s) =>
    s.occurrences.some((o) => o.progress?.pending),
  );
  useRefresh(
    pending || schedules.some((s) => s.status === "active"),
    pending ? 2500 : 15000,
  );
  return (
    <>
      <div className={ui.row}>
        <h2>Schedules</h2>
        <button type="button" className={ui.primary} onClick={plan}>
          Plan a check
        </button>
      </div>
      <p>
        Preview a quote in Plan, then choose Schedule. For a separate run,
        choose Run now and review the check settings.
      </p>
      {!enabled && (
        <div className={styles.inset}>
          <p>
            Scheduling requires a verified website, a reviewed profile and
            Scheduled work enabled in the project.
          </p>
          <Link href={back} className={ui.secondary} prefetch={false}>
            Open project
          </Link>
        </div>
      )}
      <Volume />
      {!schedules.length && (
        <div className={styles.welcome}>
          <h2>No schedules yet</h2>
          <p>Scheduled checks continue while your browser is closed.</p>
        </div>
      )}
      {schedules.map((s) => {
        const active = s.status === "active";
        const zone = s.timing.timeZone;
        return (
          <section className={styles.card} key={s.id}>
            <div className={ui.row}>
              <h2>
                {frequency(s.timing)} at {s.timing.time} · {zone}
              </h2>
              <span className={active ? styles.good : styles.badge}>
                {active
                  ? "Active"
                  : s.status === "paused"
                    ? "Paused"
                    : "Canceled"}
              </span>
            </div>
            <div>
              {s.nextDueAt && (
                <strong>Next run · {localDate(s.nextDueAt, zone)}</strong>
              )}
              <p>
                Set version {s.setVersion} · {s.targets.join(", ")} ·{" "}
                {s.markets.join(", ")} · {s.repeats}{" "}
                {s.repeats === 1 ? "repeat" : "repeats"}
              </p>
              <p>
                {s.planned} requests · {usd(s.capMicros)} estimated per run ·{" "}
                {s.missed === "fresh"
                  ? "Run one fresh check after missed runs"
                  : "Skip missed runs"}
              </p>
              {s.reason && (
                <p className={css.reason}>{s.reason.replaceAll("_", " ")}</p>
              )}
            </div>
            {s.status !== "canceled" && (
              <>
                <div className={ui.buttons}>
                  <button
                    type="button"
                    className={ui.secondary}
                    disabled={!active && !enabled}
                    onClick={() =>
                      actions.save(
                        "/schedules/" + s.id,
                        "PATCH",
                        { action: active ? "pause" : "resume" },
                        active
                          ? "Schedule paused. Checks already started will continue."
                          : "Schedule resumed from the next future run.",
                      )
                    }
                  >
                    {active ? "Pause" : "Resume"}
                  </button>
                  <button
                    type="button"
                    className={ui.remove}
                    onClick={() =>
                      actions.open({ type: "Cancel schedule", schedule: s })
                    }
                  >
                    Cancel schedule
                  </button>
                </div>
                {!active && (
                  <p>
                    Resuming starts at the next scheduled time and skips paused
                    dates.
                  </p>
                )}
              </>
            )}
            {s.occurrences.length > 0 && (
              <div>
                <strong>Recent runs</strong>
                <ul className={styles.questions}>
                  {s.occurrences.map((item) => (
                    <ScheduleRow
                      key={item.dueAt}
                      item={item}
                      back={back}
                      zone={zone}
                    />
                  ))}
                </ul>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
