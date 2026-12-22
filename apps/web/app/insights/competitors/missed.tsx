import type { CompetitorAnswer, CompetitorReport } from "@repo/contracts";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { channels } from "../links";
import ui from "../insights.module.css";
import css from "./competitors.module.css";

export function MissedQuestions({
  data,
  base,
}: {
  data: CompetitorReport;
  base: string;
}) {
  const groups = new Map<string, CompetitorAnswer[]>();
  for (const answer of data.answers) {
    if (
      answer.period !== "current" ||
      answer.customer ||
      !answer.results.some((r) => r.mentioned)
    )
      continue;
    const id = answer.promptId;
    const group = groups.get(id) ?? [];
    group.push(answer);
    groups.set(id, group);
  }
  const questions = [...groups.values()].sort(
    (a, b) =>
      b.length - a.length || a[0]!.question.localeCompare(b[0]!.question),
  );
  if (!questions.length) return null;
  const prompts = base.replace("/competitors?", "/prompts?");
  return (
    <section className={ui.card}>
      <div className={ui.bar}>
        <div>
          <h2>Questions {data.company} missed</h2>
          <p className={ui.muted}>
            Open an answer to see which competitors appeared and what the
            assistant said.
          </p>
        </div>
        <span className={ui.muted}>
          {questions.length} {questions.length === 1 ? "question" : "questions"}
        </span>
      </div>
      <ol className={css.opportunities}>
        {questions.slice(0, 5).map((group) => {
          const first = group[0]!;
          return (
            <li key={first.promptId}>
              <h3>{first.question}</h3>
              <div className={css.answers}>
                {group.slice(0, 4).map((answer) => {
                  const names = answer.results
                    .filter((r) => r.mentioned)
                    .map((r) => r.name)
                    .join(", ");
                  const query = new URLSearchParams({
                    origin: "competitors",
                    promptIdDetail: answer.promptId,
                    observationId: answer.observationId,
                  });
                  return (
                    <Link
                      prefetch={false}
                      className={css.answer}
                      key={answer.observationId}
                      href={prompts + "&" + query}
                    >
                      <span>{names}</span>
                      <small>
                        {answer.assistant} · {channels[answer.channel]} · Search{" "}
                        {answer.search ? "on" : "off"}
                      </small>
                      <ArrowUpRight size={14} aria-hidden />
                    </Link>
                  );
                })}
                {group.length > 4 && (
                  <span className={ui.muted}>
                    +{group.length - 4} more answers
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {questions.length > 5 && (
        <p className={ui.detail + " " + ui.muted}>
          Showing the five questions with the most missed answers. Select a
          competitor above for the full list.
        </p>
      )}
    </section>
  );
}
