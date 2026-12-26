"use client";

import {
  candidateAction,
  type CandidateAction,
  type CompetitorAnswer,
  type CompetitorCandidate,
  type Rival,
} from "@repo/contracts";
import {
  ArrowUpRight,
  Check,
  Merge,
  Plus,
  Search,
  Undo2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "../../dashboard/modal";
import { useMutation } from "../../dashboard/mutation";
import { channels } from "../links";
import { displayExcerpt } from "./excerpt";
import { Reviewer } from "./facts";
import ui from "../insights.module.css";
import css from "./competitors.module.css";

type Answer = Pick<
  CompetitorAnswer,
  | "promptId"
  | "observationId"
  | "channel"
  | "answerId"
  | "market"
  | "question"
  | "assistant"
  | "search"
  | "day"
>;
type Props = {
  candidates: CompetitorCandidate[];
  answers: Answer[];
  rivals: Rival[];
  canManage: boolean;
  endpoint: string;
  base: string;
  current: string;
};
type Edit =
  | { action: "add"; answer?: Answer }
  | { action: "accept" | "merge"; candidate: CompetitorCandidate }
  | { action: "removeAlias"; rivalId: string; alias: string };

const labels = {
  add: "Save competitor",
  accept: "Accept competitor",
  merge: "Merge alias",
  removeAlias: "Remove alias",
};

function command(edit: Edit, form: FormData): CandidateAction {
  if (edit.action === "removeAlias") return edit;
  if (edit.action === "merge")
    return {
      action: "merge",
      id: edit.candidate.id,
      rivalId: String(form.get("rivalId")),
    };
  const domains = String(form.get("domains") ?? "")
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);
  if (edit.action === "add")
    return {
      action: "add",
      name: String(form.get("name")),
      answerId: String(form.get("answerId")),
      domains,
    };
  return { action: "accept", id: edit.candidate.id, domains };
}

function History({ candidate }: { candidate: CompetitorCandidate }) {
  if (!candidate.history.length) return null;
  return (
    <details className={css.history}>
      <summary>Review history · {candidate.history.length}</summary>
      {candidate.history.map((item, i) => (
        <div key={i} className={ui.row}>
          <strong>
            {item.action === "removeAlias" ? "Remove alias" : item.action}
          </strong>
          <Reviewer {...item} />
        </div>
      ))}
    </details>
  );
}

export function Candidates({
  candidates,
  answers,
  rivals,
  canManage,
  endpoint,
  base,
  current,
}: Props) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const [search, setSearch] = useState("");
  const [validation, setValidation] = useState("");
  const { run, error, pending } = useMutation();
  const router = useRouter();
  const answerById = new Map(answers.map((a) => [a.answerId, a]));
  const needle = search.trim().toLowerCase();
  const filtered = candidates.filter((c) =>
    [c.name, c.domain].some((value) => value?.toLowerCase().includes(needle)),
  );
  const waiting = filtered
    .filter((c) => c.state === "pending")
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const reviewed = filtered.filter((c) => c.state !== "pending");
  const aliases = rivals.filter((r) => r.aliases.length);
  const reviewBase =
    base.replace("/competitors?", "/prompts?") +
    "&tab=discover&origin=competitors";
  const answerLink = (answer: Answer) =>
    reviewBase +
    "&promptIdDetail=" +
    answer.promptId +
    "&observationId=" +
    answer.observationId;
  const warning =
    validation ||
    (error.includes("conflicts")
      ? "This name or domain is already in use, or the review has changed. Refresh and check existing competitors."
      : edit?.action === "add" && error.startsWith("Check the details")
        ? "Use the exact name from the selected answer and check any domains."
        : error);

  function show(value: Edit | null) {
    setValidation("");
    setEdit(value);
  }
  function save(input: CandidateAction) {
    const parsed = candidateAction.safeParse(input);
    if (!parsed.success)
      return setValidation(
        parsed.error.issues[0]?.path[0] === "domains"
          ? "Enter up to ten different hostnames, without paths or prefixes."
          : "Check the name and selected answer.",
      );
    setValidation("");
    run(async (send) => {
      await send(endpoint, "POST", parsed.data);
      show(null);
      if (["accept", "merge", "add"].includes(input.action))
        router.push(current);
      router.refresh();
    });
  }

  function suggestion(c: CompetitorCandidate) {
    const source = answerById.get(c.answerId);
    const target = rivals.find((r) => r.id === c.rivalId);
    const status =
      c.state === "merged" && target ? "Merged into " + target.name : c.state;
    return (
      <li className={css.candidate} key={c.id} id={"candidate-" + c.id}>
        <div className={ui.spread}>
          <div className={ui.row}>
            <strong>{c.name}</strong>
            {c.domain && <span className={ui.muted}>{c.domain}</span>}
            {c.state !== "pending" && <span className={ui.tag}>{status}</span>}
          </div>
          <div className={ui.row}>
            <span className={ui.muted}>
              {c.count} {c.count === 1 ? "answer" : "answers"}
            </span>
            {canManage &&
              (c.state === "pending" ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    aria-label={"Accept " + c.name}
                    onClick={() => show({ action: "accept", candidate: c })}
                  >
                    <Check aria-hidden /> Accept
                  </Button>
                  {rivals.length > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      aria-label={"Merge " + c.name}
                      onClick={() => show({ action: "merge", candidate: c })}
                    >
                      <Merge aria-hidden /> Merge
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    aria-label={"Exclude " + c.name}
                    onClick={() => save({ action: "exclude", id: c.id })}
                  >
                    <X aria-hidden /> Exclude
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  aria-label={"Undo " + c.name}
                  onClick={() => save({ action: "undo", id: c.id })}
                >
                  <Undo2 aria-hidden /> Undo
                </Button>
              ))}
          </div>
        </div>
        <blockquote className={css.excerpt}>
          {displayExcerpt(c.excerpt)}
        </blockquote>
        <div className={ui.spread}>
          {source && (
            <Link
              className={css.back}
              prefetch={false}
              href={answerLink(source)}
              aria-label={"Open answer for " + c.name}
            >
              {source.assistant} · {channels[source.channel]} · Search{" "}
              {source.search ? "on" : "off"} · {source.day} · {source.market}{" "}
              <ArrowUpRight size={14} aria-hidden />
            </Link>
          )}
          <History candidate={c} />
        </div>
      </li>
    );
  }

  return (
    <>
      <div className={ui.spread}>
        <label className={css.search}>
          <Search aria-hidden size={15} />
          <Input
            className="pl-8"
            type="search"
            aria-label="Search competitors"
            placeholder="Search names or domains"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        {canManage && answers.length > 0 && (
          <Button onClick={() => show({ action: "add" })} disabled={pending}>
            <Plus aria-hidden /> Add competitor
          </Button>
        )}
      </div>
      {warning && !edit && <p role="alert">{warning}</p>}
      {pending && !edit && (
        <p role="status" className={ui.muted}>
          Updating competitors…
        </p>
      )}
      <section className={ui.card} aria-busy={pending}>
        <div className={ui.bar}>
          <h2>Suggested competitors</h2>
          <span className={ui.muted}>{waiting.length} to review</span>
        </div>
        {waiting.length ? (
          <ul>{waiting.map(suggestion)}</ul>
        ) : (
          <p className={ui.detail + " " + ui.muted}>
            {needle
              ? "No matching suggestions."
              : "No suggestions to review in these answers."}
          </p>
        )}
      </section>
      {!!reviewed.length && (
        <section className={ui.card}>
          <div className={ui.bar}>
            <h2>Reviewed</h2>
            <span className={ui.muted}>{reviewed.length}</span>
          </div>
          <ul>{reviewed.map(suggestion)}</ul>
        </section>
      )}
      {!!aliases.length && (
        <section className={ui.card}>
          <div className={ui.bar}>
            <h2>Tracked aliases</h2>
          </div>
          {aliases.map((r) => (
            <div className={ui.bar} key={r.id}>
              <strong>{r.name}</strong>
              <div className={ui.row}>
                {r.aliases.map((alias) =>
                  canManage ? (
                    <Button
                      size="sm"
                      key={alias}
                      variant="secondary"
                      disabled={pending}
                      aria-label={"Remove alias " + alias}
                      onClick={() =>
                        show({ action: "removeAlias", rivalId: r.id, alias })
                      }
                    >
                      {alias}
                      <X aria-hidden />
                    </Button>
                  ) : (
                    <span key={alias} className={ui.tag}>
                      {alias}
                    </span>
                  ),
                )}
              </div>
            </div>
          ))}
        </section>
      )}
      {edit && (
        <Modal
          confirmation={edit.action === "removeAlias"}
          title={edit.action === "add" ? "Add competitor" : labels[edit.action]}
          pending={pending}
          close={() => show(null)}
        >
          <form
            className={ui.dialog}
            onSubmit={(e) => {
              e.preventDefault();
              save(command(edit, new FormData(e.currentTarget)));
            }}
          >
            {"candidate" in edit && (
              <div className="grid gap-2">
                <strong>{edit.candidate.name}</strong>
                <blockquote className={css.excerpt}>
                  {displayExcerpt(edit.candidate.excerpt)}
                </blockquote>
              </div>
            )}
            {edit.action === "removeAlias" && (
              <p>
                Stop matching “{edit.alias}” as a name for{" "}
                {rivals.find((r) => r.id === edit.rivalId)?.name}? The original
                comparisons stay unchanged.
              </p>
            )}
            {edit.action === "add" && (
              <>
                <label>
                  Answer
                  <select
                    required
                    name="answerId"
                    defaultValue=""
                    onChange={(event) =>
                      setEdit({
                        action: "add",
                        answer: answerById.get(event.currentTarget.value),
                      })
                    }
                  >
                    <option value="" disabled>
                      Choose a saved answer
                    </option>
                    {answers.map((a) => (
                      <option key={a.answerId} value={a.answerId}>
                        {a.assistant} · {channels[a.channel]} · Search{" "}
                        {a.search ? "on" : "off"} · {a.day} · {a.market} ·{" "}
                        {a.question}
                      </option>
                    ))}
                  </select>
                </label>
                {edit.answer && (
                  <Link
                    className={css.back}
                    prefetch={false}
                    href={answerLink(edit.answer)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open selected answer <ArrowUpRight size={14} aria-hidden />
                  </Link>
                )}
                <label>
                  Name
                  <Input
                    name="name"
                    required
                    maxLength={120}
                    placeholder="Name as written in the answer"
                  />
                </label>
              </>
            )}
            {edit.action === "merge" && (
              <label>
                Merge into
                <select name="rivalId" required defaultValue="">
                  <option value="" disabled>
                    Choose a competitor
                  </option>
                  {rivals.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(edit.action === "accept" || edit.action === "add") && (
              <label>
                Domains
                <Input
                  name="domains"
                  aria-label="Domains"
                  defaultValue={
                    edit.action === "accept"
                      ? (edit.candidate.domain ?? "")
                      : ""
                  }
                  placeholder="example.com"
                />
                <span className={ui.muted}>
                  Optional. Separate multiple domains with commas.
                </span>
              </label>
            )}
            {edit.action !== "removeAlias" && (
              <p className={ui.muted}>
                Recalculate from saved answers at no extra cost. The original
                comparison stays available.
              </p>
            )}
            {warning && <p role="alert">{warning}</p>}
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : labels[edit.action]}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}
