"use client";
import {
  competitorView,
  sourceFilters,
  type SourceFilters,
  groupBy,
  type CompetitorView,
  reportQuery,
  type DashboardViews,
  type ReportFilters,
} from "@repo/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import { Modal } from "../dashboard/modal";
import { useRefresh } from "../dashboard/refresh";
import { useMutation } from "../dashboard/mutation";
import { ReportsLink } from "../reports/link";
import {
  Bookmark,
  CalendarDays,
  ListFilter,
  ChevronDown,
  LoaderCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { channels, pages, periodName, route, type Page } from "./links";
import ui from "./insights.module.css";

type Labels = { id: string; name: string }[];
type Props = CompetitorView &
  SourceFilters & {
    title: string;
    refreshing: boolean;
    workspace: string;
    project: string;
    path: string;
    filters: ReportFilters;
    views: DashboardViews;
    canManage: boolean;
    page: Page;
    reset: string;
    by: string | undefined;
    variants: boolean;
    misses: boolean;
    unmeasured: boolean;
    options: {
      buyers: Labels;
      topics: Labels;
      products: Labels;
      markets: string[];
      languages: string[];
      assistants: string[];
    };
  };
const titles = {
  cohort: "Cohort",
  channel: "Channel",
  assistant: "Assistant",
  buyerId: "Buyer",
  journey: "Buyer journey",
  market: "Country",
  language: "Language",
  topicId: "Topic",
  productId: "Product",
  track: "Track",
};
const named = (items: Labels) =>
  Object.fromEntries(items.map((v) => [v.id, v.name]));
const values = (items: string[]) =>
  Object.fromEntries(items.map((v) => [v, v]));
const extra = {
  supplier: "Supplier",
  target: "Target",
  targetUrl: "Target page",
  login: "Access",
  promptId: "Question",
};
type Panel = "Filters" | "Saved views";

function tabParams({
  by,
  variants,
  misses,
  unmeasured,
  page,
  ...comparison
}: CompetitorView &
  SourceFilters &
  Pick<Props, "page"> &
  Partial<Pick<Props, "by" | "variants" | "misses" | "unmeasured">>) {
  if (page === "sources") return sourceFilters.parse(comparison);
  if (page === "competitors") return competitorView.parse(comparison);
  const grouping = groupBy.safeParse(by);
  if (page === "visibility" && grouping.success) return { by: grouping.data };
  if (page === "prompts")
    return {
      ...(variants && { variants }),
      ...(misses && { misses }),
      ...(unmeasured && { unmeasured }),
    };
  return {};
}
function tabSuffix(input: Parameters<typeof tabParams>[0]) {
  return Object.entries(tabParams(input))
    .map(
      ([name, value]) => "&" + name + "=" + encodeURIComponent(String(value)),
    )
    .join("");
}

export function BreakdownSelect({
  by,
  dimensions,
  base,
}: {
  by: string;
  dimensions: Record<string, string>;
  base: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className={ui.selector}>
      <span className={ui.muted}>Group by</span>
      <select
        value={by}
        disabled={pending}
        onChange={(event) => {
          const href = base + "&by=" + event.currentTarget.value;
          start(() => router.push(href, { scroll: false }));
        }}
      >
        {Object.entries(dimensions).map(([value, label]) => (
          <option value={value} key={value}>
            {label}
          </option>
        ))}
      </select>
      {pending ? (
        <LoaderCircle
          aria-hidden
          size={13}
          className="motion-safe:animate-spin"
        />
      ) : (
        <ChevronDown aria-hidden size={13} />
      )}
    </label>
  );
}

export function Toolbar(props: Props) {
  const {
    filters: f,
    page,
    path,
    views,
    canManage,
    options: o,
    reset,
    workspace,
    project,
  } = props;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [filtering, startFilter] = useTransition();
  const [cohort, setCohort] = useOptimistic<string>(f.cohort);
  useRefresh(props.refreshing && !panel && !filtering, 6000);
  const [validation, setValidation] = useState("");
  const router = useRouter();
  const { run, error, pending } = useMutation();
  const choices: Record<keyof typeof titles, Record<string, string>> = {
    cohort: {
      discovery: "Discovery",
      comparison: "Comparison",
      branded: "Branded",
      all: "All questions",
    },
    channel: channels,
    assistant: values(o.assistants),
    buyerId: named(o.buyers),
    journey: {
      awareness: "Awareness",
      consideration: "Consideration",
      decision: "Decision",
      retention: "Retention",
    },
    market: values(o.markets),
    language: values(o.languages),
    topicId: named(o.topics),
    productId: named(o.products),
    track: { monitoring: "Monitoring", experiment: "Experiment" },
  };
  const fields = Object.keys(titles) as (keyof typeof titles)[];
  const more = (Object.keys(extra) as (keyof typeof extra)[]).filter(
    (k) => f[k],
  );
  const viewsPath = path + "/reports/views";
  function apply(params: URLSearchParams) {
    startFilter(() => {
      setCohort(params.get("cohort") ?? "discovery");
      router.push("/" + page + "?" + params + tabSuffix(props));
    });
  }
  function close() {
    setPanel(null);
    setValidation("");
  }
  function refresh() {
    close();
    router.refresh();
  }
  return (
    <>
      <header className={ui.spread} aria-busy={filtering}>
        {filtering && (
          <span role="status" className="sr-only">
            Updating report
          </span>
        )}
        <h1 className={ui.title}>{props.title}</h1>
        <div className={ui.row}>
          {page === "home" && (
            <ReportsLink workspace={workspace} project={project} />
          )}
          <label className={ui.selector}>
            <select
              aria-label="Question type"
              value={cohort}
              disabled={filtering}
              onChange={(event) => {
                const params = new URLSearchParams({ workspace, project });
                for (const [key, value] of Object.entries(f))
                  if (value) params.set(key, value);
                params.set("cohort", event.currentTarget.value);
                params.delete("promptId");
                apply(params);
              }}
            >
              {Object.entries(choices.cohort).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
            {filtering ? (
              <LoaderCircle
                aria-hidden
                size={13}
                className="motion-safe:animate-spin"
              />
            ) : (
              <ChevronDown aria-hidden size={13} />
            )}
          </label>
          <Button
            variant="outline"
            aria-label="Filters"
            aria-description={periodName(f.from, f.to)}
            title="Dates and filters"
            onClick={() => setPanel("Filters")}
          >
            <CalendarDays />
            {periodName(f.from, f.to)}
            <ListFilter />
          </Button>
          {(canManage || views.length > 0) && (
            <Button
              variant="outline"
              size="icon"
              aria-label="Saved views"
              title="Saved views"
              disabled={filtering}
              onClick={() => setPanel("Saved views")}
            >
              <Bookmark />
            </Button>
          )}
        </div>
      </header>
      <div className={ui.row}>
        {fields.map(
          (k) =>
            k !== "cohort" &&
            f[k] && (
              <span className={ui.tag} key={k}>
                {choices[k][f[k]] ?? f[k]}
              </span>
            ),
        )}
        {more.map((k) => (
          <span className={ui.tag} key={k}>
            {extra[k]} · {f[k]}
          </span>
        ))}
      </div>
      {panel && (
        <Modal
          title={panel}
          wide={panel === "Filters"}
          pending={pending}
          close={close}
        >
          <div className={ui.dialog}>
            {panel === "Filters" && (
              <form
                className={ui.stack}
                onSubmit={(event) => {
                  event.preventDefault();
                  const requested = Object.fromEntries(
                    Array.from(new FormData(event.currentTarget)).filter(
                      ([, v]) => v,
                    ),
                  );
                  const parsed = reportQuery.safeParse(requested);
                  if (!parsed.success)
                    return setValidation(
                      "Check your time zone and dates. Both date ranges need two dates in order. The comparison must end before the current period.",
                    );
                  const params = new URLSearchParams({ workspace, project });
                  for (const [key, value] of Object.entries(parsed.data))
                    params.set(key, value);
                  close();
                  apply(params);
                }}
              >
                <div className={ui.fields}>
                  <label>
                    From
                    <input
                      type="date"
                      name="from"
                      required
                      defaultValue={f.from}
                    />
                  </label>
                  <label>
                    To
                    <input type="date" name="to" required defaultValue={f.to} />
                  </label>
                  <label>
                    Previous from
                    <input
                      type="date"
                      name="previousFrom"
                      defaultValue={f.previousFrom}
                    />
                  </label>
                  <label>
                    Previous to
                    <input
                      type="date"
                      name="previousTo"
                      defaultValue={f.previousTo}
                    />
                  </label>
                  {fields.map((k) => (
                    <label key={k}>
                      {titles[k]}
                      <select
                        aria-label={titles[k]}
                        name={k}
                        defaultValue={f[k] ?? ""}
                      >
                        {k !== "cohort" && <option value="">All</option>}
                        {f[k] && !Object.hasOwn(choices[k], f[k]) && (
                          <option value={f[k]}>{f[k]}</option>
                        )}
                        {Object.entries(choices[k]).map(([key, label]) => (
                          <option value={key} key={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <label>
                    Time zone
                    <input name="timeZone" required defaultValue={f.timeZone} />
                  </label>
                  {more.map((k) => (
                    <label key={k}>
                      {extra[k]}
                      <input name={k} defaultValue={f[k]} />
                    </label>
                  ))}
                </div>
                {validation && <p role="alert">{validation}</p>}
                <div className={ui.spread}>
                  <Link prefetch={false} href={reset} onClick={close}>
                    Reset filters
                  </Link>
                  <Button type="submit">Apply filters</Button>
                </div>
              </form>
            )}
            {panel === "Saved views" && canManage && (
              <form
                className={ui.stack}
                onSubmit={(event) => {
                  event.preventDefault();
                  const name = String(
                    new FormData(event.currentTarget).get("name") ?? "",
                  ).trim();
                  if (!name) return setValidation("Enter a view name.");
                  run(async (send) => {
                    await send(viewsPath, "POST", {
                      name,
                      page,
                      filters: f,
                      ...tabParams(props),
                    });
                    refresh();
                  });
                }}
              >
                <label>
                  View name
                  <input name="name" required maxLength={80} />
                </label>
                <p className={ui.muted}>
                  Share these dates and filters with your project. New answers
                  in this period appear automatically.
                </p>
                {validation && <p role="alert">{validation}</p>}
                <Button type="submit" disabled={pending}>
                  Save
                </Button>
              </form>
            )}
            {panel === "Saved views" && (
              <div className={ui.stack}>
                {!views.length && <p>No saved views for this project yet.</p>}
                {views.map((v) => (
                  <div key={v.id} className={ui.spread}>
                    <div>
                      <Link
                        href={
                          route(v.page, workspace, project, v.filters) +
                          tabSuffix(v)
                        }
                        prefetch={false}
                        onClick={close}
                      >
                        {v.name}
                      </Link>
                      <p className={ui.muted}>
                        {pages[v.page]} ·{" "}
                        {periodName(v.filters.from, v.filters.to)}
                      </p>
                    </div>
                    {canManage && (
                      <button
                        className={ui.button}
                        aria-label={"Delete " + v.name}
                        disabled={pending}
                        onClick={() => {
                          if (
                            window.confirm(
                              "Delete this view for all project members?",
                            )
                          )
                            run(async (send) => {
                              await send(viewsPath + "/" + v.id, "DELETE");
                              refresh();
                            });
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {panel !== "Filters" && error && (
              <p role="alert">
                {error.includes("conflicts")
                  ? "Choose a different view name."
                  : error}
              </p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
