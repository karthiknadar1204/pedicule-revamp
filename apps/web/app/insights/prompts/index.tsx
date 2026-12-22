import {
  dashboardCursor,
  dashboardRecords,
  reportGroups,
  resourceId,
  unmeasuredPrompts,
  type VisibilityReport,
} from "@repo/contracts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { read } from "../../dashboard/api";
import { portfolio } from "../../dashboard/paths";
import { Icon } from "../glyph";
import { carry, channels, type Query } from "../links";
import { OriginalAnswer, Repeats } from "./question";
import { Questions, type PromptRow } from "./questions";
import ui from "../insights.module.css";
import css from "./prompts.module.css";

type Props = {
  report: VisibilityReport;
  query: Query;
  path: string;
  base: string;
  live: string;
  canManage: boolean;
};

const listKeys = ["by", "variants", "misses", "unmeasured", "promptCursor"];
const originKeys = [
  "metric",
  "result",
  "group",
  "groupChannel",
  "recordCursor",
  "groupCursor",
];

function backLink(base: string, query: Query) {
  const { origin } = query;
  if (origin === "home" || origin === "visibility")
    return {
      href: carry(base.replace("/prompts?", "/" + origin + "?"), query, [
        "by",
        ...originKeys,
      ]),
      label: "Back to " + origin,
    };
  return { href: carry(base, query, listKeys), label: "Back to prompts" };
}

function Pager({
  first,
  cursor,
  next,
  name,
}: {
  first: string;
  cursor: string | undefined;
  next: string | null;
  name: string;
}) {
  if (!cursor && !next) return null;
  return (
    <nav className={css.pager} aria-label="Pagination">
      {cursor && (
        <Link prefetch={false} href={first} className={ui.button}>
          First page
        </Link>
      )}
      {next && (
        <Link
          prefetch={false}
          href={carry(first, { [name]: next }, [name])}
          className={ui.button}
        >
          Next page <Icon name="arrow" />
        </Link>
      )}
    </nav>
  );
}

async function Detail({ report, query, path, base }: Props) {
  const {
    promptIdDetail: promptId,
    observationId,
    promptChannel,
    repeatCursor,
  } = query;
  if (
    !promptId ||
    !resourceId.safeParse(promptId).success ||
    (observationId !== undefined &&
      !resourceId.safeParse(observationId).success) ||
    (promptChannel !== undefined && !Object.hasOwn(channels, promptChannel))
  )
    notFound();

  const params = new URLSearchParams({ promptId, limit: "25" });
  if (promptChannel) params.set("channel", promptChannel);
  if (!query.origin) params.set("variants", String(query.variants === "true"));
  if (observationId) params.set("observationId", observationId);
  else if (repeatCursor) params.set("cursor", repeatCursor);

  const records = await read(
    path + "/reports/" + report.snapshotId + "/records?" + params,
    dashboardRecords,
  );
  const row = records.rows[0];
  if (
    !row ||
    row.promptId !== promptId ||
    (observationId && row.observationId !== observationId)
  )
    notFound();

  const first = carry(base, query, [
    ...listKeys,
    ...originKeys,
    "origin",
    "promptIdDetail",
    "promptChannel",
  ]);
  const question = carry(first, query, ["repeatCursor"]);
  const back = backLink(base, query);

  return (
    <div className={ui.stack}>
      <nav aria-label="Return to report" className={css.history}>
        {observationId && (
          <Link prefetch={false} className={css.back} href={question}>
            <Icon name="back" /> Back to question
          </Link>
        )}
        <Link prefetch={false} className={css.back} href={back.href}>
          <Icon name="back" />
          {back.label}
        </Link>
      </nav>
      {observationId ? (
        <OriginalAnswer path={path} row={row} />
      ) : (
        <>
          <Repeats records={records} question={question} />
          <Pager
            first={first}
            cursor={repeatCursor}
            next={records.next}
            name="repeatCursor"
          />
        </>
      )}
    </div>
  );
}

async function loadRows(
  path: string,
  params: URLSearchParams,
  unmeasured: boolean,
  misses: boolean,
) {
  if (unmeasured) {
    const page = await read(path + "/unmeasured?" + params, unmeasuredPrompts);
    return {
      next: page.next,
      rows: page.rows.map((question): PromptRow => ({
        id: question.id,
        label: question.text,
        question,
        result: null,
      })),
    };
  }
  params.set("by", "promptId");
  if (misses) params.set("misses", "true");
  const page = await read(path + "/groups?" + params, reportGroups);
  return {
    next: page.next,
    rows: page.rows.map(
      ({ value, label, question, channel, metrics }): PromptRow => ({
        id: value,
        label,
        question,
        result: {
          channel,
          rate: metrics.mentionRate,
          scheduled: metrics.scheduled,
        },
      }),
    ),
  };
}

export async function Prompts(props: Props) {
  const { report, query, path, base, canManage } = props;
  for (const cursor of [query.promptCursor, query.repeatCursor])
    if (cursor !== undefined && !dashboardCursor.safeParse(cursor).success)
      notFound();
  if (query.promptIdDetail !== undefined || query.observationId !== undefined)
    return <Detail {...props} />;

  const variants = query.variants === "true";
  const unmeasured = query.unmeasured === "true";
  const misses = !unmeasured && query.misses === "true";
  const params = new URLSearchParams({
    variants: String(variants),
    limit: "25",
  });
  if (query.promptCursor) params.set("cursor", query.promptCursor);
  const page = await loadRows(
    path + "/reports/" + report.snapshotId,
    params,
    unmeasured,
    misses,
  );

  const root = carry(base, query, ["by"]);
  const section = variants ? root + "&variants=true" : root;
  const views = [
    { label: "All prompts", href: section, active: !misses && !unmeasured },
    {
      label: "Consistent misses",
      href: section + "&misses=true",
      active: misses,
    },
    {
      label: "Unchecked prompts",
      href: section + "&unmeasured=true",
      active: unmeasured,
    },
  ];
  const library =
    portfolio(report.workspaceId) +
    "&project=" +
    report.projectId +
    "&view=library";
  return (
    <div className={ui.stack}>
      <section className={ui.card}>
        <div className={css.header}>
          <nav className={css.tabs} aria-label="Prompt source">
            <Link
              prefetch={false}
              href={root}
              aria-current={!variants ? "page" : undefined}
            >
              Buyer questions
            </Link>
            <Link
              prefetch={false}
              href={root + "&variants=true"}
              aria-current={variants ? "page" : undefined}
            >
              Generated variants
            </Link>
          </nav>
          <Link prefetch={false} href={library} className={ui.button}>
            Manage questions <Icon name="arrow" />
          </Link>
        </div>
        <div className={css.controls}>
          <nav className={css.views} aria-label="Prompt list">
            {views.map(({ label, href, active }) => (
              <Link
                prefetch={false}
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
              >
                {label}
              </Link>
            ))}
          </nav>
          <p className={ui.muted}>
            {unmeasured
              ? "Current questions with no matching checks in this report."
              : misses
                ? "No brand mention in at least two eligible answers from the same channel."
                : "Mention rates are shown by channel. Changes apply to the current question across all channels."}
          </p>
        </div>
        {page.rows.length ? (
          <Questions
            key={carry(props.live, query, listKeys)}
            rows={page.rows}
            path={path}
            canManage={canManage}
            base={carry(base, query, listKeys)}
          />
        ) : (
          <div className={css.empty}>
            <strong>
              {misses
                ? "No consistent misses"
                : unmeasured
                  ? "No unchecked prompts"
                  : "No checks in this view"}
            </strong>
            <p className={ui.muted}>
              {misses || unmeasured
                ? "Try another date range or adjust the report filters."
                : "Look under Unchecked prompts or change your report filters."}
            </p>
          </div>
        )}
      </section>
      <Pager
        first={carry(base, query, ["by", "variants", "misses", "unmeasured"])}
        cursor={query.promptCursor}
        next={page.next}
        name="promptCursor"
      />
    </div>
  );
}
