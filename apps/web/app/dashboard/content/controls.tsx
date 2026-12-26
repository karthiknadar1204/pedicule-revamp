import {
  contentCommand,
  type ContentCommand,
  type ArticleCommand,
  type ContentDashboard,
} from "@repo/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "../modal";
import { time } from "../providers/format";
import { Facts } from "../search/research/history";
import { weekdays } from "./calendar";

export type Controls = {
  pending: boolean;
  error: string;
  submit: (command: ContentCommand) => void;
  close: () => void;
};

export function Confirm<C extends ContentCommand | ArticleCommand>({
  title,
  detail,
  command,
  submit,
  error,
  pending,
  close,
}: Omit<Controls, "submit"> & {
  submit: (command: C) => void;
  title: string;
  detail: string;
  command: C;
}) {
  return (
    <Modal title={title} pending={pending} close={close} confirmation>
      <DialogDescription>{detail}</DialogDescription>
      {error && <p role="alert">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={pending} onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={pending}
          variant={
            ["cancel", "dismiss", "discard"].includes(command.action)
              ? "destructive"
              : "default"
          }
          onClick={() => submit(command)}
        >
          {pending ? "Saving…" : title}
        </Button>
      </div>
    </Modal>
  );
}

export function Suggest({ close, pending, error, submit }: Controls) {
  const [keyword, edit] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const command = contentCommand.safeParse({
    action: "suggest",
    id,
    keyword: keyword.trim(),
  });
  return (
    <Modal title="Suggest a topic" pending={pending} close={close}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (command.success) submit(command.data);
        }}
      >
        <p>
          Research already finds topics for your audience. Add a subject here if
          you want it considered sooner.
        </p>
        <Label className="grid gap-2">
          Topic
          <Input
            value={keyword}
            disabled={pending}
            onChange={(e) => edit(e.target.value)}
            placeholder="What should the article cover?"
            required
            maxLength={120}
          />
        </Label>
        <p className="text-sm text-muted-foreground">
          Your connected providers may charge for checking audience fit and
          keyword demand. A suitable topic can enter the queue even if search
          volume is unknown.
        </p>
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={pending || !command.success}>
          {pending ? "Submitting…" : "Check topic"}
        </Button>
      </form>
    </Modal>
  );
}

export function Automation({
  data,
  close,
  pending,
  error,
  submit,
}: Controls & { data: ContentDashboard }) {
  const { schedule, canManage } = data;
  const [enabled, enable] = useState(schedule.enabled);
  const [refill, replenish] = useState(schedule.refill);
  const [pace, setPace] = useState(String(schedule.articlesPerWeek));
  const [days, setDays] = useState(schedule.quietDays);
  const [review, confirm] = useState(false);
  const command = contentCommand.safeParse({
    action: "settings",
    enabled,
    refill,
    quietDays: days,
    articlesPerWeek: Number(pace),
  });
  return (
    <Modal title="Content automation" pending={pending} close={close}>
      <div className="grid gap-3">
        <Facts
          rows={[
            ["Current pace", schedule.quota + " per week"],
            ["Starts this week", schedule.usedThisWeek],
            ["Available ideas", data.counts.available],
            ["Next check", schedule.nextCheck && time(schedule.nextCheck)],
            [
              "Research check",
              schedule.researchAt && time(schedule.researchAt),
            ],
            ["Last resumed", schedule.resumedAt && time(schedule.resumedAt)],
          ]}
        />
        {schedule.pauseReason && (
          <p>
            {schedule.pauseReason}
            {schedule.pausedAt && " · " + time(schedule.pausedAt)}
          </p>
        )}
        {schedule.reason && schedule.reason !== schedule.pauseReason && (
          <p>{schedule.reason}</p>
        )}
        {schedule.blockers.length > 0 && (
          <ul className="grid list-inside list-disc gap-1 text-sm text-chart-4">
            {schedule.blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        )}
      </div>
      <fieldset
        disabled={pending || !canManage}
        className="grid gap-4 border-t pt-5"
      >
        <Label className="flex items-center gap-2">
          <Checkbox checked={enabled} onCheckedChange={enable} /> Automatically
          schedule articles
        </Label>
        <p className="-mt-2 text-sm text-muted-foreground">
          Each eligible start automatically researches search results and
          prepares a draft using your DataForSEO and AI credits. Drafts stay in
          review until publication.
        </p>
        <Label className="flex items-center gap-2">
          <Checkbox checked={refill} onCheckedChange={replenish} /> Refill the
          queue with recurring research
        </Label>
        <p className="-mt-2 text-sm text-muted-foreground">
          This also updates the schedule in Topic research. You can refill the
          queue without scheduling articles. Pausing automation stops both.
        </p>
        <Label className="flex items-center justify-between gap-3">
          Articles per week
          <Input
            type="number"
            min={1}
            max={7}
            required
            className="w-20"
            value={pace}
            onChange={(e) => setPace(e.target.value)}
          />
        </Label>
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-medium">Quiet weekdays</legend>
          <div className="grid grid-cols-7 gap-1">
            {weekdays.map((name, i) => {
              const day = (i + 1) % 7;
              const quiet = days.includes(day);
              return (
                <Button
                  key={name}
                  variant={quiet ? "secondary" : "outline"}
                  aria-pressed={quiet}
                  aria-label={name}
                  size="sm"
                  className="px-0 text-xs aria-pressed:border-chart-4/50 aria-pressed:text-chart-4"
                  onClick={() =>
                    setDays(
                      quiet ? days.filter((d) => d !== day) : [...days, day],
                    )
                  }
                >
                  {name}
                </Button>
              );
            })}
          </div>
          <p className="text-sm text-muted-foreground">
            Skip starts on selected days in{" "}
            {schedule.timeZone === "UTC"
              ? "UTC"
              : "either UTC or " + schedule.timeZone}
            . Keep at least one day available.
          </p>
        </fieldset>
      </fieldset>
      {!review && error && <p role="alert">{error}</p>}
      {canManage && (
        <Button
          disabled={pending || !command.success}
          onClick={() => {
            if (!command.success) return;
            if (enabled || refill) confirm(true);
            else submit(command.data);
          }}
        >
          {pending ? "Saving…" : "Save automation"}
        </Button>
      )}
      {review && command.success && (
        <Confirm
          command={command.data}
          title="Confirm schedule"
          detail={[
            enabled
              ? "Automatic scheduling may charge DataForSEO for search results and your AI provider for topic checks, research, planning, writing and illustrations."
              : "Automatic scheduling will be off.",
            refill
              ? "Recurring research can incur AI and DataForSEO charges."
              : "Recurring research will be off.",
          ].join(" ")}
          pending={pending}
          error={error}
          close={() => confirm(false)}
          submit={submit}
        />
      )}
    </Modal>
  );
}
