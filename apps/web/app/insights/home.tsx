import {
  can,
  dashboardRecords,
  providerState,
  reportGroups,
  schedules,
  type DashboardStatus,
  type Workspace,
  type Project,
  type VisibilityReport,
} from "@repo/contracts";
import { Radar } from "lucide-react";
import Link from "next/link";
import { read } from "../dashboard/api";
import { ProfileSetup } from "../dashboard/projects";
import {
  localDate,
  observations,
  payers,
  usd,
} from "../dashboard/providers/format";
import { Icon } from "./glyph";
import { channels } from "./links";
import { Summary } from "./summary";
import ui from "./insights.module.css";

type Props = {
  path: string;
  report: VisibilityReport;
  status: DashboardStatus;
  workspace: Workspace;
  project: Project;
  settings: string;
  base: string;
};

async function missedAnswer(snapshot: string) {
  const groups = await read(
    snapshot + "/groups?by=promptId&misses=true&limit=1",
    reportGroups,
  );
  const missed = groups.rows[0];
  const scope = missed
    ? "&promptId=" + missed.value + "&channel=" + missed.channel
    : "";
  const records = await read(
    snapshot + "/records?result=missed&limit=1" + scope,
    dashboardRecords,
  );
  return records.rows[0];
}

export async function Home({
  path,
  report,
  status,
  workspace,
  project,
  settings,
  base,
}: Props) {
  const { metrics: m } = report;
  const [missed, budgets, recurring] = await Promise.all([
    m.eligible > m.mentionRate.numerator
      ? missedAnswer(path + "/reports/" + report.snapshotId)
      : null,
    can(workspace.role, "spend")
      ? read(path + "/budgets", providerState.shape.budgets)
      : null,
    can(workspace.role, "schedules.manage")
      ? read(path + "/schedules", schedules)
      : null,
  ]);
  const upcoming = recurring
    ?.flatMap((s) =>
      s.status === "active" && s.nextDueAt ? [{ ...s, due: s.nextDueAt }] : [],
    )
    .sort((a, b) => a.due.localeCompare(b.due));
  const paused =
    (!project.scheduled && recurring?.some((s) => s.status !== "canceled")) ||
    (!!recurring?.some((s) => s.status === "paused") && !upcoming?.length);
  const stale =
    status.latest &&
    new Date().getTime() - Date.parse(status.latest) > 7 * 86400000;
  const partial =
    m.eligible < m.scheduled ||
    m.citationCoverage.numerator < m.eligible ||
    m.judgmentCoverage.numerator < m.judgmentCoverage.denominator;
  const providers = settings + "&view=providers";
  const prompts = base.replace("/home?", "/prompts?");
  return (
    <>
      {m.eligible > 0 && (
        <p className={ui.headline}>
          {m.mentionRate.numerator} of {m.eligible} eligible{" "}
          {m.eligible === 1 ? "answer" : "answers"} mentioned{" "}
          <span>{project.name}</span>.
        </p>
      )}
      {(status.latest || status.running > 0 || paused || partial) && (
        <div className={ui.spread}>
          <div className={ui.row}>
            {paused && <span className={ui.loss}>Paused</span>}
            {status.running > 0 && (
              <span className={ui.tag}>Running · {status.running}</span>
            )}
            {stale && <span className={ui.loss}>Stale · Over 7 days</span>}
            {partial && <span className={ui.loss}>Partial coverage</span>}
            {status.latest && (
              <span className={ui.muted}>
                Latest check ·{" "}
                {localDate(status.latest, report.filters.timeZone)}
              </span>
            )}
          </div>
          {status.latest && (
            <Link
              prefetch={false}
              href={base.replace("/home?", "/visibility?")}
            >
              View visibility <Icon name="arrow" />
            </Link>
          )}
        </div>
      )}
      {!status.latest ? (
        <section className={ui.start}>
          <Radar aria-hidden size={27} />
          <h2>Start tracking visibility</h2>
          {status.reviewed ? (
            <>
              <p>
                Run a check on a buyer question to see your first answer here.
              </p>
              <div>
                <Link
                  prefetch={false}
                  href={settings + "&view=library"}
                  className={ui.primary}
                >
                  Open question library <Icon name="arrow" />
                </Link>
              </div>
            </>
          ) : (
            <ProfileSetup workspace={workspace} project={project} />
          )}
        </section>
      ) : (
        <Summary report={report} base={base} full={false} />
      )}
      <div className={ui.grid}>
        {missed && (
          <section className={ui.feature}>
            <div className={ui.row}>
              <Icon name="prompts" />
              Missed question
            </div>
            <h2>{missed.question}</h2>
            <p>
              {missed.assistant} · {channels[missed.channel]} · {missed.market}{" "}
              · {missed.day}
            </p>
            <div>
              <Link
                prefetch={false}
                className={ui.button}
                href={
                  prompts +
                  "&origin=home&promptIdDetail=" +
                  missed.promptId +
                  "&observationId=" +
                  missed.observationId
                }
              >
                Open missed answer <Icon name="arrow" />
              </Link>
            </div>
          </section>
        )}
        {status.latest && (
          <section className={ui.panel}>
            <div className={ui.spread}>
              <h2>Sample coverage</h2>
              <Link prefetch={false} href={base + "&metric=collection"}>
                Check details <Icon name="arrow" />
              </Link>
            </div>
            <div className={ui.spread}>
              <span>Eligible answers</span>
              <strong>
                {m.eligible} / {m.scheduled}
              </strong>
            </div>
            <div className={ui.spread}>
              <span>Complete citation data</span>
              <strong>
                {m.citationCoverage.numerator} / {m.eligible}
              </strong>
            </div>
            <div className={ui.spread}>
              <span>Recommendations assessed</span>
              <strong>
                {m.judgmentCoverage.numerator} /{" "}
                {m.judgmentCoverage.denominator}
              </strong>
            </div>
            {Object.entries(report.excluded).map(([reason, n]) => (
              <p className={ui.muted} key={reason}>
                {reason.replaceAll("_", " ")} · {n}
              </p>
            ))}
          </section>
        )}
        <section className={ui.panel}>
          <div className={ui.spread}>
            <h2>Upcoming checks</h2>
            <Icon name="clock" />
          </div>
          {!upcoming ? (
            <p className={ui.muted}>Only the owner can view schedules.</p>
          ) : paused ? (
            <p>Scheduled checks are paused.</p>
          ) : !upcoming.length ? (
            <p className={ui.muted}>No upcoming checks.</p>
          ) : (
            upcoming.slice(0, 3).map((s) => (
              <div key={s.id}>
                <strong>{localDate(s.due, s.timing.timeZone)}</strong>
                <p className={ui.muted}>
                  {s.targets.join(", ")} · {observations(s.planned)}
                </p>
              </div>
            ))
          )}
          {recurring && (
            <div>
              <Link prefetch={false} href={providers + "&section=schedules"}>
                Manage schedules <Icon name="arrow" />
              </Link>
            </div>
          )}
        </section>
        <section className={ui.panel}>
          <div className={ui.spread}>
            <h2>Current spend</h2>
            <Icon name="wallet" />
          </div>
          {!budgets ? (
            <p className={ui.muted}>Only the owner can view budgets.</p>
          ) : !budgets.some((b) => b.enabled) ? (
            <p className={ui.muted}>No active budgets.</p>
          ) : (
            budgets
              .filter((b) => b.enabled)
              .map((b) => (
                <div key={b.funding}>
                  <strong>
                    {payers[b.funding]} · {b.period}
                  </strong>
                  <p>
                    {usd(b.spentMicros)} spent · {usd(b.availableMicros)}{" "}
                    remaining
                  </p>
                  <p className={ui.muted}>
                    {observations(b.availableUnits)} left
                    {b.heldMicros > 0
                      ? " · " + usd(b.heldMicros) + " reserved"
                      : ""}
                  </p>
                </div>
              ))
          )}
          {budgets && (
            <div>
              <Link prefetch={false} href={providers + "&section=budgets"}>
                Manage budgets <Icon name="arrow" />
              </Link>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
