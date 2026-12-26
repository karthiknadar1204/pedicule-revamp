import {
  keywordQuote,
  keywordTrackLimit,
  normalizeKeywords,
  type KeywordQuote,
  type RankDepth,
  type KeywordOperation,
} from "@repo/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "../../modal";
import { useMutation } from "../../mutation";
import { usd } from "../../providers/format";
import { Choice, marketName } from "./market";
import {
  canReviewSaved,
  errors,
  names,
  type RequestKind,
  type Actions,
} from "./shared";

const descriptions = {
  overview:
    "Measure search demand, difficulty, advertising costs and intent together.",
  volume: "Get the average monthly Google searches for each term.",
  difficulty:
    "Check ranking difficulty in bulk, including terms with missing scores.",
  suggestions: "Find phrases containing the seed, ordered by search volume.",
  related: "Find other searches connected to the seed.",
  domain: "Measure authority and backlinks for this site across all markets.",
  snapshot:
    "Inspect the first page, questions, forums and AI Overview without updating rank history.",
  live: "Read Google results immediately without updating rank history.",
  rank: "Update tracked positions. A miss in the top 30 needs confirmation in the top 100.",
  track:
    "Add terms to this market’s ranking list. Existing history stays intact.",
  autocomplete:
    "Find search phrases for free. Google autocomplete does not measure volume.",
};
const researchOptions = Object.entries(names)
  .filter(([key]) => key !== "track")
  .map(([value, label]) => ({ value: value as RequestKind, label }));
const termLimit = (kind: RequestKind) => {
  if (kind === "track") return keywordTrackLimit;
  if (kind === "rank") return 100;
  if (kind === "overview" || kind === "volume") return 700;
  if (kind === "difficulty") return 1000;
  return 1;
};

function TermChoices({
  title,
  terms,
  choose,
}: {
  title: string;
  terms: string[];
  choose: (keyword: string) => void;
}) {
  if (!terms.length) return null;
  return (
    <div className="grid min-w-0 gap-2">
      <p className="text-xs text-muted-foreground">{title}</p>
      <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
        {terms.map((term) => (
          <Button
            key={term}
            type="button"
            variant="outline"
            size="sm"
            className="h-auto max-w-full py-1 text-left whitespace-normal"
            onClick={() => choose(term)}
          >
            {term}
          </Button>
        ))}
      </div>
    </div>
  );
}

function Review({
  quote,
  domain,
  pending,
  error,
  close,
  confirm,
}: {
  quote: KeywordQuote;
  domain: string | null;
  pending: boolean;
  error: string;
  close: () => void;
  confirm: () => void;
}) {
  const { request, count, cached, costMicros } = quote;
  const { operation, keywords, depth, limit } = request;
  return (
    <Modal
      confirmation
      title={cached ? "Use saved results" : "Review DataForSEO request"}
      pending={pending}
      close={close}
    >
      <DialogDescription>
        {names[operation]} · {marketName(request)}
      </DialogDescription>
      <p className="max-h-32 overflow-y-auto">
        {operation === "domain" ? domain : keywords.join(", ")}
      </p>
      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <span>{cached ? "New cost" : "Estimated cost"}</span>
        <strong className="tabular-nums">{usd(costMicros)} USD</strong>
      </div>
      <p className="text-[13px] text-muted-foreground">
        {cached ? (
          "This request reuses saved data without a new provider charge."
        ) : (
          <>
            {count} {count === 1 ? "task" : "tasks"} on your DataForSEO account.{" "}
            {(operation === "suggestions" || operation === "related") &&
              "Up to " + limit + " results. "}
            {(operation === "live" || operation === "rank") &&
              "Top " + depth + " results. "}
            {operation === "rank" &&
              depth === 30 &&
              "Includes possible top-100 confirmation. "}
            One-time request.
          </>
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      <Button disabled={pending || !!error} onClick={confirm}>
        {pending
          ? "Submitting…"
          : cached
            ? "Use saved results"
            : "Run " + names[operation].toLowerCase()}
      </Button>
    </Modal>
  );
}

export function Research({
  data,
  path,
  queries,
  operation,
  keywords: initial,
  close,
  updated,
}: Actions & {
  queries: string[];
  operation: RequestKind;
  keywords: string[];
}) {
  const { run, pending, error, clearError } = useMutation();
  const [kind, setKind] = useState(operation);
  const [text, setText] = useState(initial.join("\n"));
  const [fresh, setFresh] = useState(false);
  const [limit, setLimit] = useState(100);
  const [depth, setDepth] = useState<RankDepth>(100);
  const [quote, review] = useState<KeywordQuote | null>(null);
  const [modifiers, setModifiers] = useState("");
  const [phrases, setPhrases] = useState<string[] | null>(null);
  const { country, language, domain, schedule } = data;
  const max = termLimit(kind);
  const split = text
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);
  const terms = normalizeKeywords(split);
  const rejected = split.some((t) => !normalizeKeywords([t]).length);
  const tracking = kind === "track";
  const free = tracking || kind === "autocomplete";
  const cacheable = !free && kind !== "rank" && kind !== "live";
  const reviewSaved = canReviewSaved(data) && cacheable && !fresh;
  const options =
    kind === "rank"
      ? data.tracked.filter((row) => !row.pending).map((row) => row.keyword)
      : normalizeKeywords([...data.queries, ...queries]);
  const rankInvalid =
    kind === "rank" && terms.some((t) => !options.includes(t));
  const expansion = kind === "suggestions" || kind === "related";
  const additions = modifiers
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const invalidModifiers =
    additions.length > 8 || additions.some((t) => t.length > 48);
  const invalid =
    (kind === "autocomplete" && invalidModifiers) ||
    (kind !== "domain" &&
      (rejected || !terms.length || terms.length > max || rankInvalid));
  function choose(next: RequestKind) {
    clearError();
    setKind(next);
    if (next === "rank" && depth === 10) setDepth(100);
    setText(termLimit(next) === 1 ? (terms[0] ?? "") : terms.join("\n"));
    setPhrases(null);
    setFresh(false);
  }
  function submit() {
    if (invalid) return;
    run(async (send) => {
      if (kind === "track") {
        await send(
          path + "/track",
          "POST",
          { country, language, tracked: true, keywords: terms },
          errors,
        );
        updated("Tracking updated.", "Rankings");
      } else if (kind === "autocomplete") {
        const response = await send(
          path + "/suggest",
          "POST",
          {
            language,
            seed: terms[0],
            modifiers: additions,
          },
          errors,
        );
        setPhrases((await response.json()).keywords);
      } else {
        const operation: KeywordOperation = kind;
        const response = await send(
          path + "/quote",
          "POST",
          {
            country,
            language,
            operation,
            keywords: operation === "domain" ? [] : terms,
            depth: operation === "rank" || operation === "live" ? depth : 10,
            limit: expansion ? limit : 100,
            fresh,
          },
          errors,
        );
        review(keywordQuote.parse(await response.json()));
      }
    });
  }
  function confirm(estimate: KeywordQuote) {
    run(async (send) => {
      await send(path + "/run", "POST", { quote: estimate }, errors);
      updated(
        estimate.cached
          ? "Reused saved results · $0.00"
          : "Request queued. See Activity for results.",
        estimate.cached
          ? kind === "domain"
            ? "Domain"
            : "Research"
          : "Activity",
        estimate,
      );
    });
  }
  return (
    <Modal
      title={tracking ? names.track : "Keyword research"}
      pending={pending}
      close={close}
    >
      <form
        className="grid min-w-0 gap-5 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset className="grid min-w-0 grid-cols-1 gap-4" disabled={pending}>
          <p className="text-muted-foreground">
            {domain} · {marketName(data)}
          </p>
          {!tracking && (
            <Choice
              title="Research type"
              value={kind}
              choose={choose}
              options={researchOptions}
            />
          )}
          <p>{descriptions[kind]}</p>
          {kind !== "domain" && (
            <>
              <label className="grid gap-1.5">
                {max === 1 ? "Keyword" : "Keywords, one per line"}
                <Textarea
                  value={text}
                  required
                  className="max-h-52"
                  onChange={(e) => {
                    setText(e.target.value);
                    setPhrases(null);
                  }}
                />
              </label>
              {(rejected || terms.length > max || rankInvalid) && (
                <p role="alert">
                  {rejected
                    ? "Use up to 80 characters and 10 words per keyword."
                    : rankInvalid
                      ? "Select tracked keywords without an active check."
                      : "Use at most " + max + " keywords per request."}
                </p>
              )}
              <TermChoices
                title={
                  kind === "rank"
                    ? "Tracked keywords"
                    : "Search Console queries"
                }
                terms={options.filter((q) => !terms.includes(q)).slice(0, 8)}
                choose={(q) => {
                  setText(max === 1 ? q : [...terms, q].join("\n"));
                  setPhrases(null);
                }}
              />
            </>
          )}
          {expansion && (
            <label className="grid gap-2">
              Maximum results
              <Input
                type="number"
                min={1}
                max={1000}
                required
                value={limit || ""}
                onChange={(e) => setLimit(Number(e.target.value))}
              />
            </label>
          )}
          {(kind === "rank" || kind === "live") && (
            <Choice
              title="Search depth"
              value={depth}
              choose={setDepth}
              options={(kind === "rank"
                ? ([30, 100] as const)
                : ([10, 30, 100] as const)
              ).map((value) => ({ value, label: "Top " + value }))}
            />
          )}
          {kind === "autocomplete" && (
            <>
              <label className="grid gap-1.5">
                Modifiers (optional)
                <Input
                  placeholder="Up to eight, separated by commas"
                  value={modifiers}
                  onChange={(e) => {
                    setModifiers(e.target.value);
                    setPhrases(null);
                  }}
                />
              </label>
              {invalidModifiers && (
                <p role="alert">
                  Use up to eight modifiers of 48 characters each.
                </p>
              )}
              {phrases &&
                (phrases.length ? (
                  <TermChoices
                    title="Select a phrase to measure it"
                    terms={phrases}
                    choose={(q) => {
                      choose("overview");
                      setText(q);
                    }}
                  />
                ) : (
                  <p>No suggestions returned.</p>
                ))}
            </>
          )}
          {cacheable && (
            <label className="flex items-start gap-2">
              <Checkbox
                checked={fresh}
                onCheckedChange={setFresh}
                className="mt-0.5 shrink-0"
              />
              Request fresh data even if saved results are available
            </label>
          )}
          {tracking && schedule.enabled && (
            <p>
              Scheduled checks are on. New terms will use DataForSEO credits at
              the next eligible check.
            </p>
          )}
          {reviewSaved ? (
            <p>Check for saved results without spending DataForSEO credits.</p>
          ) : (
            !free &&
            data.readiness !== "ready" && (
              <p role="alert">
                Check DataForSEO access and website verification before running
                paid research.
              </p>
            )
          )}
          {!quote && error && <p role="alert">{error}</p>}
          <Button
            type="submit"
            disabled={
              invalid ||
              (!free && !reviewSaved && data.readiness !== "ready") ||
              pending
            }
          >
            {pending
              ? "Working…"
              : tracking
                ? "Track keywords"
                : kind === "autocomplete"
                  ? "Find phrases"
                  : "Review cost"}
          </Button>
        </fieldset>
      </form>
      {quote && (
        <Review
          quote={quote}
          domain={domain}
          pending={pending}
          error={error}
          close={() => {
            review(null);
            clearError();
          }}
          confirm={() => confirm(quote)}
        />
      )}
    </Modal>
  );
}
