import type { OutcomePeriod, OutcomeReading } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { localDate } from "../../dashboard/providers/format";
import { percent } from "../links";

export const outcomeNames = {
  improved: "Improved",
  declined: "Declined",
  no_clear_change: "No clear change",
  insufficient: "Insufficient observations",
  invalid: "Invalid comparison",
} satisfies Record<OutcomeReading["status"], string>;

const format = new Intl.NumberFormat("en", {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

function points(n: number | null) {
  return n === null ? "—" : format.format(n) + " pp";
}

function rate(n: number | null, total: number) {
  if (n === null || !total) return "—";
  return (
    <>
      {n.toLocaleString("en")}/{total.toLocaleString("en")}
      <span className="block text-xs text-muted-foreground">
        {percent(n / total)}
      </span>
    </>
  );
}

function counts(p: OutcomePeriod) {
  return {
    "Brand mentions": rate(p.mentions, p.answers),
    "Control mentions": rate(p.controlMentions, p.controlAnswers),
    "Site citations": rate(p.siteCitations, p.citationAnswers),
    "Page citations":
      p.pageCitations === null
        ? "New page"
        : rate(p.pageCitations, p.citationAnswers),
    "Search clicks": p.clicks?.toLocaleString("en") ?? "—",
    "GA4 sessions": p.sessions?.toLocaleString("en") ?? "—",
  };
}

export function Comparison({
  reading,
  timeZone,
}: {
  reading: OutcomeReading;
  timeZone: string;
}) {
  const { before, after, status, matchedQuestions, reasons, interval } =
    reading;
  const previous = counts(before);
  const current = counts(after);
  const metrics = Object.keys(previous) as (keyof typeof previous)[];
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{outcomeNames[status]}</Badge>
        <span className="text-xs text-muted-foreground">
          {matchedQuestions} matched{" "}
          {matchedQuestions === 1 ? "question" : "questions"}
        </span>
      </div>
      {!!reasons.length && (
        <ul className="grid gap-1 text-[13px] text-chart-4">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-3 gap-2 border-y py-3">
        {[
          ["Mention change", points(reading.changePoints)],
          ["Control change", points(reading.controlPoints)],
          ["Difference", points(reading.netPoints)],
        ].map(([label, value]) => (
          <div key={label}>
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 font-medium sm:text-lg">{value}</p>
          </div>
        ))}
      </div>
      <div className="text-[13px] text-muted-foreground">
        {interval && (
          <p className="mb-1 text-foreground">
            95% interval for mention change · {points(interval[0])} to{" "}
            {points(interval[1])}
          </p>
        )}
        Changes use equal weight per matched question. The difference subtracts
        the control change. Values are in percentage points (pp).
      </div>
      <Table className="table-fixed text-[13px]">
        <TableHeader>
          <TableRow>
            <TableHead className="w-[40%]">Observed</TableHead>
            <TableHead className="text-right">Before</TableHead>
            <TableHead className="text-right">After</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {metrics.map((metric) => (
            <TableRow key={metric}>
              <TableCell className="whitespace-normal">{metric}</TableCell>
              <TableCell className="text-right whitespace-normal">
                {previous[metric]}
              </TableCell>
              <TableCell className="text-right whitespace-normal">
                {current[metric]}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="grid gap-1 text-xs text-muted-foreground">
        <p>Before · {localDate(before.from, timeZone)} to publication</p>
        <p>
          After · {localDate(after.from, timeZone)} to{" "}
          {localDate(after.to, timeZone)}
        </p>
        <p>
          Traffic covers complete days for the site. A dash means there is no
          comparable data. Other changes can also affect these results.
        </p>
      </div>
    </div>
  );
}
