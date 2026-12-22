import type { ReportFilters, VisibilityReport } from "@repo/contracts";
import Link from "next/link";
import styles from "../library/library.module.css";
import ui from "../workspace.module.css";
import css from "./reports.module.css";
import { channels } from "./metrics";

const additional = {
  productId: "Product",
  promptId: "Question",
  topicId: "Topic",
  target: "Target",
  supplier: "Supplier",
  login: "Access",
  journey: "Journey",
  targetUrl: "Target page",
  track: "Track",
} satisfies Partial<Record<keyof ReportFilters, string>>;

export function Filters({
  report,
  base,
}: {
  report: VisibilityReport;
  base: string;
}) {
  const { workspaceId, projectId, filters } = report;
  const comparison = !!(filters.previousFrom || filters.previousTo);
  const expanded = !!(filters.market || filters.language || filters.assistant);
  return (
    <form action="/dashboard" method="get" className={styles.card}>
      <input type="hidden" name="workspace" value={workspaceId} />
      <input type="hidden" name="project" value={projectId} />
      <input type="hidden" name="view" value="reports" />
      <input type="hidden" name="version" value={filters.version} />
      <div className={css.filters}>
        <label>
          From
          <input type="date" name="from" defaultValue={filters.from} required />
        </label>
        <label>
          To
          <input type="date" name="to" defaultValue={filters.to} required />
        </label>
        <label>
          Channel
          <select name="channel" defaultValue={filters.channel ?? ""}>
            <option value="">All channels</option>
            {Object.entries(channels).map(([key, title]) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label>
          Cohort
          <select name="cohort" defaultValue={filters.cohort}>
            <option value="discovery">Discovery</option>
            <option value="branded">Branded</option>
            <option value="comparison">Comparison</option>
            <option value="all">All questions</option>
          </select>
        </label>
      </div>
      <details open={expanded || comparison}>
        <summary>Compare periods and more filters</summary>
        <div className={css.filters}>
          <label>
            Previous from
            <input
              type="date"
              name="previousFrom"
              defaultValue={filters.previousFrom}
            />
          </label>
          <label>
            Previous to
            <input
              type="date"
              name="previousTo"
              defaultValue={filters.previousTo}
            />
          </label>
          <label>
            Time zone
            <input name="timeZone" defaultValue={filters.timeZone} required />
          </label>
          <label>
            Market
            <input
              name="market"
              defaultValue={filters.market}
              placeholder="All markets"
            />
          </label>
          <label>
            Language
            <input
              name="language"
              defaultValue={filters.language}
              placeholder="All languages"
            />
          </label>
          <label>
            Assistant
            <input
              name="assistant"
              defaultValue={filters.assistant}
              placeholder="All assistants"
            />
          </label>
        </div>
      </details>
      {Object.entries(additional).map(([key, name]) => {
        const value = filters[key as keyof typeof additional];
        if (!value) return null;
        return (
          <label className={styles.check} key={key}>
            <input type="checkbox" defaultChecked name={key} value={value} />
            {name} · {value}
          </label>
        );
      })}
      <div className={ui.row}>
        <p>
          {filters.timeZone}
          {filters.cohort === "discovery" && " · Unbranded questions only"}
        </p>
        <div className={ui.buttons}>
          <Link className={ui.secondary} prefetch={false} href={base}>
            Reset
          </Link>
          <button type="submit" className={ui.primary}>
            Apply filters
          </button>
        </div>
      </div>
    </form>
  );
}
