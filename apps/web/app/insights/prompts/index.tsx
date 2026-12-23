import {
  dashboardCursor,
  sourceFilters,
  dashboardRecords,
  reportGroups,
  resourceId,
  unmeasuredPrompts,
  type VisibilityReport,
} from "@repo/contracts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReportSheet } from "@/components/ui/detail-sheet";
import { read } from "../../dashboard/api";
import { Icon } from "../glyph";
import { carry, channels, insightsPath, type Query } from "../links";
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
  beforeFirstCheck: boolean;
  buyers: { id: string; name: string }[];
  topics: { id: string; name: string }[];
};

const listKeys = ["by", "variants", "misses", "unmeasured", "promptCursor"];
const originKeys = [
  "proposal",
  "history",
  "actions",
  "mode",
  "tab",
  ...Object.keys(sourceFilters.shape),
  "article",
  "batch",
  "versionId",
  "comparisonMarket",
  "outcomeView",
  "period",
  "metric",
  "result",
  "group",
  "groupChannel",
  "recordCursor",
  "groupCursor",
];

function backLink(base: string, query: Query) {
  const { origin } = query;
  if (origin === "insights" && query.workspace && query.project) {
    return {
      href: carry(insightsPath(query.workspace, query.project), query, [
        "proposal",
        "history",
        "actions",
      ]),
      label: "Back to insights",
    };
  }
  if (
    origin === "sources" ||
    origin === "competitors" ||
    origin === "home" ||
    origin === "visibility"
  )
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
  if (query.period === "previous") params.set("period", "previous");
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
    <ReportSheet
      key={observationId ?? question}
      title={row.question}
      closeHref={back.href}
      navigation={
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
      }
    >
      {observationId ? (
        <OriginalAnswer
          path={path}
          row={row}
          compareId={
            query.origin === "competitors" && query.mode === "current"
              ? report.snapshotId
              : null
          }
        />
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
    </ReportSheet>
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
          citations: metrics.ownedPage,
          scheduled: metrics.scheduled,
        },
      }),
    ),
  };
}

function promptListText({
  firstRun,
  variants,
  unmeasured,
  misses,
}: {
  firstRun: boolean;
  variants: boolean;
  unmeasured: boolean;
  misses: boolean;
}) {
  if (firstRun)
    return {
      hint: "Run your first check to see which answers mention your brand.",
      title: variants
        ? "No generated variants yet"
        : "Add your first buyer question",
      action: variants
        ? "Create a variant from a buyer question in the question library."
        : "Choose a buyer group and topic in the question library, then write a question.",
    };
  const adjust = "Try another date range or adjust the report filters.";
  if (unmeasured)
    return {
      hint: "Current questions with no matching checks in this report.",
      title: "No unchecked prompts",
      action: adjust,
    };
  if (misses)
    return {
      hint: "At least two eligible answers on a channel and no brand mentions.",
      title: "No consistent misses",
      action: adjust,
    };
  return {
    hint: "One row per prompt and channel. Owned citations use only answers with complete citation data.",
    title: "No checks in this view",
    action: "Look under Unchecked prompts or change your report filters.",
  };
}

export async function Prompts(props: Props) {
  const { report, query, path, base, canManage, buyers, topics } = props;
  for (const cursor of [query.promptCursor, query.repeatCursor])
    if (cursor !== undefined && !dashboardCursor.safeParse(cursor).success)
      notFound();
  const detail =
    query.promptIdDetail !== undefined || query.observationId !== undefined;

  const variants = query.variants === "true";
  const firstRun = props.beforeFirstCheck && query.misses !== "true";
  const unmeasured = query.unmeasured === "true" || firstRun;
  const misses = !unmeasured && query.misses === "true";
  const text = promptListText({ firstRun, variants, unmeasured, misses });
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

  const root = carry(query.snapshotId ? base : props.live, query, ["by"]);
  const section = variants ? root + "&variants=true" : root;
  const views = firstRun
    ? []
    : [
        {
          label: "Checked prompts",
          href: section,
          active: !misses && !unmeasured,
        },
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
  const controls = (
    <div className={css.controls}>
      {views.length > 0 && (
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
      )}
      {firstRun && <p className={css.hint}>{text.hint}</p>}
    </div>
  );
  return (
    <div className={ui.stack}>
      <section className={css.prompts}>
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
        </div>
        {page.rows.length ? (
          <Questions
            controls={controls}
            hint={firstRun ? null : text.hint}
            key={carry(props.live, query, listKeys)}
            rows={page.rows.map((row) => ({
              ...row,
              buyer: buyers.find((buyer) => buyer.id === row.question?.buyerId)
                ?.name,
              topic: topics.find((topic) => topic.id === row.question?.topicId)
                ?.name,
            }))}
            paged={Boolean(query.promptCursor || page.next)}
            path={path}
            canManage={canManage}
            base={carry(base, query, listKeys)}
          />
        ) : (
          <>
            {controls}
            <div className={css.empty}>
              <strong>{text.title}</strong>
              {misses && <p className={ui.muted}>{text.hint}</p>}
              <p className={ui.muted}>{text.action}</p>
            </div>
          </>
        )}
      </section>
      <Pager
        first={carry(base, query, ["by", "variants", "misses", "unmeasured"])}
        cursor={query.promptCursor}
        next={page.next}
        name="promptCursor"
      />
      {detail && <Detail {...props} />}
    </div>
  );
}
