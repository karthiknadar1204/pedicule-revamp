import {
  nextDates,
  timing,
  type CheckSettings,
  type ScheduleInput,
  type SpendQuote,
  type Timing,
} from "@repo/contracts";
import { useEffect, useState } from "react";
import { payers, usd } from "./format";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";

export type Recurrence = Pick<ScheduleInput, "timing" | "missed">;
const zones = Intl.supportedValuesOf("timeZone");
const days = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function localDate(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "shortOffset",
  }).format(new Date(iso));
}

export function frequency(rule: Timing) {
  return rule.weekday === null ? "Daily" : "Every " + days[rule.weekday];
}

export function ScheduleForm({
  quote,
  settings,
  disabled,
  create,
}: {
  quote: SpendQuote;
  settings: CheckSettings;
  disabled: boolean;
  create: (input: Recurrence) => void;
}) {
  const [rule, setRule] = useState<Timing>({
    cadence: "daily",
    time: "09:00",
    timeZone: settings.timeZone || "UTC",
    weekday: null,
  });
  const [missed, setMissed] = useState<Recurrence["missed"]>("fresh");
  const [approved, setApproved] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const valid = timing.safeParse(rule);
  const dates = valid.success ? nextDates(valid.data, now, 3) : [];
  const first = dates[0];
  useEffect(() => {
    if (!first) return;
    const timer = setTimeout(
      () => {
        setApproved(false);
        setNow(new Date());
      },
      Date.parse(first) - now.getTime(),
    );
    return () => clearTimeout(timer);
  }, [first, now]);
  function change(update: Partial<Timing>) {
    setApproved(false);
    setNow(new Date());
    setRule({ ...rule, ...update });
  }
  const runs = rule.cadence === "weekly" ? 4 : 28;
  return (
    <>
      <div className={styles.grid}>
        <label>
          Cadence
          <select
            value={rule.cadence}
            onChange={(e) =>
              change(
                e.target.value === "daily"
                  ? { cadence: "daily", weekday: null }
                  : { cadence: "weekly", weekday: 1 },
              )
            }
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
        </label>
        {rule.weekday !== null && (
          <label>
            Day of week
            <select
              value={rule.weekday}
              onChange={(e) => change({ weekday: Number(e.target.value) })}
            >
              {days.map((day, i) => (
                <option key={day} value={i}>
                  {day}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Local time
          <input
            type="time"
            required
            value={rule.time}
            onChange={(e) => change({ time: e.target.value })}
          />
        </label>
        <label>
          Time zone
          <input
            value={rule.timeZone}
            list="schedule-zones"
            required
            maxLength={80}
            onChange={(e) => change({ timeZone: e.target.value })}
          />
          <datalist id="schedule-zones">
            <option value="UTC" />
            {zones.map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
        </label>
        <label>
          Missed runs
          <select
            value={missed}
            onChange={(e) => {
              setApproved(false);
              setMissed(e.target.value === "fresh" ? "fresh" : "skip");
            }}
          >
            <option value="fresh">Run one fresh check</option>
            <option value="skip">Skip missed runs</option>
          </select>
        </label>
      </div>
      {valid.success ? (
        <div aria-live="polite">
          <strong>Next three runs</strong>
          {dates.map((date) => (
            <p key={date}>{localDate(date, valid.data.timeZone)}</p>
          ))}
        </div>
      ) : (
        <p role="alert">
          Enter a time and a valid time zone, such as Asia/Kolkata.
        </p>
      )}
      <p>
        When clocks move forward, a missing time shifts forward by the gap. When
        clocks move back, only the first occurrence runs.
      </p>
      <p>
        {runs} runs over four weeks ·{" "}
        {(runs * quote.planned).toLocaleString("en")} requests ·{" "}
        {usd(quote.cost.total * runs)} maximum. Each run needs sufficient
        budget.
      </p>
      {!settings.scheduleReady && (
        <p role="alert">
          Verify your website, review its profile and enable Scheduled work on
          the project page before scheduling.
        </p>
      )}
      <label className={styles.check}>
        <input
          type="checkbox"
          aria-label="Approve recurring charges"
          aria-describedby="schedule-terms"
          checked={approved}
          onChange={(e) => setApproved(e.target.checked)}
          disabled={disabled || !valid.success || !settings.scheduleReady}
        />
        <span id="schedule-terms">
          I approve up to {usd(quote.cost.total)} per {rule.cadence} run until I
          pause or cancel · {payers[quote.plan.funding]}
        </span>
      </label>
      <button
        className={ui.primary}
        type="button"
        disabled={
          !approved || disabled || !valid.success || !settings.scheduleReady
        }
        onClick={() => valid.success && create({ timing: valid.data, missed })}
      >
        Create schedule
      </button>
    </>
  );
}
