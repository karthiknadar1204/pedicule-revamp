import { operationWindow, operations, type Operations } from "@repo/contracts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { read } from "./api";
import { usd } from "./providers/format";
import { percent } from "../insights/links";
import ui from "../insights/insights.module.css";

function Totals({ values }: { values: Record<string, number | string> }) {
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border tabular-nums lg:grid-cols-4">
      {Object.entries(values).map(([label, value]) => (
        <div key={label} className="min-w-0 bg-card px-5 py-4">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-2 break-all text-xl font-medium tracking-tight">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const stamp = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});
function Health({ data }: { data: Operations }) {
  const { providers, recent } = data;
  const sum = (key: "total" | "pending" | "failed" | "costMicros") =>
    providers.reduce((total, p) => total + p[key], 0);
  return (
    <>
      <Totals
        values={{
          Requests: sum("total"),
          Pending: sum("pending"),
          "Failed or unresolved": sum("failed"),
          "Recorded cost": usd(sum("costMicros")),
        }}
      />
      <section className={ui.card}>
        <header className={ui.bar}>
          <h2>Provider health</h2>
          <span className={ui.muted}>All request types</span>
        </header>
        {!providers.length ? (
          <p className={ui.detail}>No requests in this period.</p>
        ) : (
          <table className={ui.table}>
            <thead>
              <tr>
                <th>Provider</th>
                <th>Completed</th>
                <th>Pending</th>
                <th>Failed or unresolved</th>
                <th>Canceled</th>
                <th>Recorded cost</th>
              </tr>
            </thead>
            <tbody>
              {providers.map((p) => (
                <tr key={p.supplier}>
                  <th scope="row">{p.supplier}</th>
                  <td data-label="Completed">
                    {p.completed} / {p.total}
                  </td>
                  <td data-label="Pending">{p.pending}</td>
                  <td data-label="Failed or unresolved">{p.failed}</td>
                  <td data-label="Canceled">{p.canceled}</td>
                  <td data-label="Recorded cost">{usd(p.costMicros)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {recent.length > 0 && (
        <section className={ui.card}>
          <header className={ui.bar}>
            <h2>Recent requests</h2>
            <span className={ui.muted}>Latest {recent.length} · UTC</span>
          </header>
          {recent.map((r) => (
            <details
              key={r.reference + r.createdAt}
              className="border-t px-5 py-3 text-sm"
            >
              <summary className="cursor-pointer">
                <span className="ml-1 capitalize">{r.purpose}</span> ·{" "}
                {r.supplier} · {r.status}{" "}
                <time
                  dateTime={r.createdAt}
                  className="ml-2 text-xs text-muted-foreground"
                >
                  {stamp.format(new Date(r.createdAt))}
                </time>
              </summary>
              <p className="mt-2 break-words text-xs text-muted-foreground">
                Project {r.project} · Request {r.reference} ·{" "}
                {r.model ?? r.supplier} · {r.funding} · {r.outcome ?? r.status}{" "}
                · {r.costMicros === null ? "Cost pending" : usd(r.costMicros)}
                {r.finishedAt &&
                  " · " +
                    (
                      (Date.parse(r.finishedAt) - Date.parse(r.createdAt)) /
                      1000
                    ).toFixed(1) +
                    "s"}
              </p>
            </details>
          ))}
        </section>
      )}
    </>
  );
}
function Growth({ data }: { data: Operations }) {
  return (
    <>
      <Totals
        values={{
          Accounts: data.accounts,
          "New accounts": data.daily.reduce((n, d) => n + d.accounts, 0),
          Workspaces: data.workspaces,
          "Active projects": data.activeProjects,
        }}
      />
      <section className={ui.card}>
        <div className={ui.bar}>
          <h2>Daily activity</h2>
          <span className={ui.muted}>Days with activity · UTC</span>
        </div>
        {!data.daily.length ? (
          <p className={ui.detail}>No activity in this period.</p>
        ) : (
          <table className={ui.table}>
            <thead>
              <tr>
                <th>Day</th>
                <th>New accounts</th>
                <th>Active projects</th>
                <th>All requests</th>
                <th>Measurement answers</th>
              </tr>
            </thead>
            <tbody>
              {data.daily.map((r) => (
                <tr key={r.day}>
                  <th scope="row">{r.day}</th>
                  <td data-label="New accounts">{r.accounts}</td>
                  <td data-label="Active projects">{r.projects}</td>
                  <td data-label="All requests">{r.checks}</td>
                  <td data-label="Measurement answers">{r.answers}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function Conversions({ data }: { data: Operations }) {
  const stages = {
    "Reviewed website": data.reviewed,
    "Published question set": data.published,
    "First measured answer": data.measured,
    "Multiple successful runs": data.returning,
    "Verified provider key": data.keyed,
    "Active schedule": data.scheduled,
  };
  return (
    <section className={ui.card}>
      <header className={ui.bar}>
        <h2>Project conversions</h2>
        <span className={ui.muted}>
          All {data.projects} projects · All time
        </span>
      </header>
      {Object.entries(stages).map(([label, count]) => (
        <div key={label} className="grid gap-2 border-t px-5 py-4 text-sm">
          <div className={ui.spread}>
            <span>{label}</span>
            <span className="tabular-nums">
              {count} / {data.projects} ·{" "}
              {percent(data.projects ? count / data.projects : null)}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-secondary">
            <div
              className="h-full rounded bg-primary"
              style={{
                width:
                  (data.projects ? (100 * count) / data.projects : 0) + "%",
              }}
            />
          </div>
        </div>
      ))}
      <p className={ui.detail}>
        Each rate uses all projects. Key verification and scheduling are
        optional. Multiple runs require answers in two separate comparisons.
      </p>
    </section>
  );
}
const tabs = { health: "Health", growth: "Growth", conversions: "Conversions" };
export async function OperatorDashboard({
  base,
  section,
  days,
}: {
  base: string;
  section: string;
  days: string;
}) {
  if (!Object.hasOwn(tabs, section) || !operationWindow.safeParse(days).success)
    notFound();
  const data = await read("/api/v1/operations?days=" + days, operations);
  return (
    <div className={ui.main}>
      <div className={ui.spread}>
        <h1>Operations</h1>
        <span className={ui.muted}>All workspaces · Read only</span>
      </div>
      <div className={ui.spread}>
        <nav aria-label="Operator dashboard" className={ui.tabs}>
          {Object.entries(tabs).map(([key, name]) => (
            <Link
              key={key}
              prefetch={false}
              href={base + "&section=" + key + "&days=" + days}
              aria-current={key === section ? "page" : undefined}
            >
              {name}
            </Link>
          ))}
        </nav>
        {section !== "conversions" && (
          <nav aria-label="Time period" className={ui.tabs}>
            {["7", "30", "90"].map((n) => (
              <Link
                key={n}
                prefetch={false}
                href={base + "&section=" + section + "&days=" + n}
                aria-current={days === n ? "page" : undefined}
              >
                {n} days
              </Link>
            ))}
          </nav>
        )}
      </div>
      {section === "health" ? (
        <Health data={data} />
      ) : section === "growth" ? (
        <Growth data={data} />
      ) : (
        <Conversions data={data} />
      )}
    </div>
  );
}
