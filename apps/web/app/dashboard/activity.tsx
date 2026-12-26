import {
  activityCategory,
  activityPage,
  activitySearch,
  projects,
} from "@repo/contracts";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ArrowUpRight } from "lucide-react";
import { read } from "./api";
import { portfolio, workspacePath } from "./paths";
import ui from "./workspace.module.css";
import styles from "./activity.module.css";

const timestamp = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

export async function History({
  workspaceId,
  query,
}: {
  workspaceId: string;
  query: Record<string, string | undefined>;
}) {
  const base =
    portfolio(workspaceId) +
    "&view=activity" +
    (query.context ? "&context=" + query.context : "");
  const path = workspacePath(workspaceId);
  const params = new URLSearchParams();
  for (const key of Object.keys(activitySearch.shape)) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  const parsed = activitySearch.safeParse(Object.fromEntries(params));
  const [list, result] = await Promise.all([
    read(path + "/projects", projects),
    parsed.success
      ? read(path + "/activity/search?" + params, activityPage)
      : null,
  ]);
  const page = Number(parsed.data?.page ?? 1);
  const project = list.find(
    (item) => item.id === (query.projectId || query.context),
  );
  function go(n: number) {
    const search = new URLSearchParams(params);
    search.set("page", String(n));
    return base + "&" + search;
  }
  return (
    <>
      <div className={ui.row}>
        <h1>Activity</h1>
        {project && (
          <Link
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={
              portfolio(workspaceId) +
              "&project=" +
              project.id +
              "&view=providers&section=connections#workflow-activity"
            }
            prefetch={false}
          >
            Workflow activity <ArrowUpRight />
          </Link>
        )}
      </div>
      <form
        action="/dashboard"
        method="get"
        className={styles.filters}
        key={params.toString()}
      >
        <input type="hidden" name="workspace" value={workspaceId} />
        <input type="hidden" name="view" value="activity" />
        {query.context && (
          <input type="hidden" name="context" value={query.context} />
        )}
        <label className={styles.search}>
          Search activity
          <input
            type="search"
            name="q"
            placeholder="Events, projects or people"
            maxLength={160}
            defaultValue={query.q}
          />
        </label>
        <label>
          Project
          <select name="projectId" defaultValue={query.projectId}>
            <option value="">All projects</option>
            {list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Category
          <select name="category" defaultValue={query.category}>
            <option value="">All categories</option>
            {activityCategory.options.map((value) => (
              <option key={value} value={value}>
                {value[0]!.toUpperCase() + value.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label>
          From (UTC)
          <input type="date" name="from" defaultValue={query.from} />
        </label>
        <label>
          To (UTC)
          <input type="date" name="to" defaultValue={query.to} />
        </label>
        <div className={ui.buttons}>
          <button className={ui.primary}>Search</button>
          <Link href={base} className={ui.secondary} prefetch={false}>
            Reset
          </Link>
        </div>
      </form>
      {!result ? (
        <p role="alert">
          Check the filters and make sure the start date precedes or matches the
          end date.
        </p>
      ) : (
        <>
          {!result.records.length && (
            <p role="status">No activity matches these filters.</p>
          )}
          <ol className={styles.results}>
            {result.records.map((entry) => (
              <li key={entry.category + entry.id} className={styles.record}>
                <div>
                  <strong>{entry.label}</strong>
                  <p>
                    <span>{entry.category}</span> · {entry.actorName}
                    {entry.projectName && " · " + entry.projectName}
                  </p>
                </div>
                <time dateTime={entry.createdAt}>
                  {timestamp.format(new Date(entry.createdAt))}
                </time>
              </li>
            ))}
          </ol>
          {(result.hasMore || page > 1) && (
            <nav className={ui.row} aria-label="Activity pages">
              <span>Page {page}</span>
              <div className={ui.buttons}>
                {page > 1 && (
                  <Link
                    className={ui.secondary}
                    href={go(page - 1)}
                    prefetch={false}
                  >
                    Previous
                  </Link>
                )}
                {result.hasMore && (
                  <Link
                    className={ui.secondary}
                    href={go(page + 1)}
                    prefetch={false}
                  >
                    Next
                  </Link>
                )}
              </div>
            </nav>
          )}
        </>
      )}
    </>
  );
}
