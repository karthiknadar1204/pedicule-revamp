import { researchSchedule, type ResearchDashboard } from "@repo/contracts";
import { CalendarClock, ScanSearch } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "../../modal";
import { useMutation } from "../../mutation";

const errors = {
  CONNECTION_UNAVAILABLE:
    "Check your provider connections before starting research.",
  SITE_UNVERIFIED: "Verify your website first.",
  WORKFLOW_UNAVAILABLE:
    "The research worker is unavailable. Check the run history before trying again.",
  REQUEST_CONFLICT: "Research is already running for this project.",
  RESEARCH_NOT_READY:
    "Research is blocked. Check project readiness and try again.",
  INVALID_INPUT: "Check the research settings and try again.",
};

type Props = {
  path: string;
  schedule: ResearchDashboard["schedule"];
  canRun: boolean;
  canCompare: boolean;
  saved: (notice: string) => void;
};

function Settings({
  path,
  schedule,
  canRun,
  canCompare,
  saved,
  recurring,
  close,
}: Props & { recurring: boolean; close: () => void }) {
  const { run, pending, error, clearError } = useMutation();
  const [id] = useState(() => crypto.randomUUID());
  const [review, confirm] = useState(false);
  const [enabled, enable] = useState(schedule.enabled);
  const [pace, setPace] = useState(String(schedule.articlesPerWeek));
  const [v2, chooseV2] = useState(schedule.policy === "v2");
  const [shadow, compare] = useState(!recurring && !canRun && canCompare);
  const [ignoreDead, retry] = useState(false);
  const policy = v2 ? "v2" : "default";
  const [topics, editTopics] = useState(
    (schedule.blockedTopics ?? []).join("\n"),
  );
  const blockedTopics = [
    ...new Set(
      topics
        .split("\n")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
  const planned = {
    enabled,
    articlesPerWeek: Number(pace),
    policy,
    blockedTopics,
  };
  const validSchedule = researchSchedule.safeParse(planned).success;
  const blocked = recurring
    ? (enabled && !canRun) || !validSchedule
    : shadow
      ? !canCompare
      : !canRun;
  const action = recurring
    ? "Save schedule"
    : shadow
      ? "Run comparison"
      : "Start research";

  function submit() {
    run(async (send) => {
      if (recurring) {
        await send(path + "/schedule", "POST", planned, errors);
        saved(
          enabled
            ? "Scheduled research is on."
            : "Settings saved. Scheduled research is off.",
        );
      } else {
        await send(
          path + "/run",
          "POST",
          { id, policy, shadow, ignoreDead: shadow && ignoreDead },
          errors,
        );
        saved(shadow ? "Comparison requested." : "Research requested.");
      }
      close();
    });
  }

  return (
    <Modal
      title={recurring ? "Research schedule" : "One-time research"}
      pending={pending}
      close={close}
    >
      <p>
        Find topics for your audience using your business profile, website,
        Google searches and previously measured keywords.
      </p>
      {recurring && (
        <>
          <label className="grid gap-2">
            Articles per week
            <Input
              type="number"
              required
              value={pace}
              onChange={(e) => setPace(e.target.value)}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            This sets the target number of ideas. Research does not write or
            publish articles.
          </p>
          <details open={!!schedule.blockedTopics?.length}>
            <summary className="cursor-pointer text-sm">
              Topic exclusions (optional)
            </summary>
            <Textarea
              className="mt-2"
              aria-label="Topic exclusions"
              value={topics}
              onChange={(e) => editTopics(e.target.value)}
              placeholder="One topic per line"
            />
            <p className="mt-2 text-xs text-muted-foreground">
              Applies to scheduled and one-time research. Website crawl
              exclusions are separate.
            </p>
          </details>
          {!validSchedule && (
            <p role="alert">
              Use 1 to 7 articles per week and up to 50 topics of 120 characters
              each.
            </p>
          )}
          <label className="flex items-center gap-2">
            <Checkbox checked={enabled} onCheckedChange={enable} />
            Enable recurring research
          </label>
        </>
      )}
      <div className="grid gap-2">
        <label className="flex items-center gap-2">
          <Checkbox checked={v2} onCheckedChange={chooseV2} />
          Use V2 research
        </label>
        <p className="pl-6 text-xs text-muted-foreground">
          V2 starts with more AI suggestions and checks related searches in
          smaller groups.
        </p>
      </div>
      {!recurring && (
        <div className="grid gap-2">
          <label className="flex items-center gap-2">
            <Checkbox checked={shadow} onCheckedChange={compare} />
            Compare without saving ideas
          </label>
          <p className="pl-6 text-xs text-muted-foreground">
            Save only the comparison and provider charges. Future topic choices
            stay unchanged.
          </p>
          {shadow && (
            <label className="mt-2 flex items-center gap-2 pl-6">
              <Checkbox checked={ignoreDead} onCheckedChange={retry} />
              Retry searches that found no ideas
            </label>
          )}
        </div>
      )}
      {error && !review && <p role="alert">{error}</p>}
      <Button
        disabled={blocked || pending}
        onClick={() => (recurring && !enabled ? submit() : confirm(true))}
      >
        {recurring && !enabled ? action : "Review and confirm"}
      </Button>
      {review && (
        <Modal
          title={
            recurring
              ? "Schedule recurring research?"
              : shadow
                ? "Run a comparison?"
                : "Run research once?"
          }
          confirmation
          pending={pending}
          close={() => {
            confirm(false);
            clearError();
          }}
        >
          <DialogDescription>
            {v2 ? "V2" : "Default"} research ·{" "}
            {recurring ? "Recurring" : "One run"}
          </DialogDescription>
          <p>
            DataForSEO and your AI provider may charge your connected accounts
            for new requests
            {recurring ? " until you turn this schedule off" : ""}.{" "}
            {shadow
              ? "This comparison leaves your project’s ideas unchanged."
              : "This only finds ideas. No articles will be published."}
          </p>
          {error && <p role="alert">{error}</p>}
          <Button disabled={pending || blocked} onClick={submit}>
            {pending ? "Submitting…" : action}
          </Button>
        </Modal>
      )}
    </Modal>
  );
}

export function Controls(props: Props) {
  const [panel, open] = useState<"run" | "schedule" | null>(null);
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => open("schedule")}>
        <CalendarClock /> Schedule {props.schedule.enabled ? "on" : "off"}
      </Button>
      <Button
        disabled={!props.canRun && !props.canCompare}
        onClick={() => open("run")}
      >
        <ScanSearch /> Run research
      </Button>
      {panel && (
        <Settings
          {...props}
          recurring={panel === "schedule"}
          close={() => open(null)}
        />
      )}
    </div>
  );
}
