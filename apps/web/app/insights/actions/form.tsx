"use client";

import type {
  AcceptAction,
  ActionReport,
  ActionUpdate,
  Proposal,
  TrackedAction,
} from "@repo/contracts";
import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
  SheetClose,
  SheetFooter,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useMutation } from "../../dashboard/mutation";
import { actionErrors } from "./errors";

type Assignment = Pick<ActionReport, "members" | "actorId">;
type Task = (
  | { mode: "accept"; proposal: Proposal; assignment: Assignment; href: string }
  | { mode: "assign"; action: TrackedAction; assignment: Assignment }
  | { mode: "inspect" | "verify"; action: TrackedAction }
) & { endpoint: string };

const labels = {
  accept: {
    trigger: "Accept",
    title: "Accept insight",
    submit: "Accept action",
  },
  assign: {
    trigger: "Edit action",
    title: "Edit assignment",
    submit: "Save changes",
  },
  inspect: {
    trigger: "Inspect page",
    title: "Inspect page",
    submit: "Run inspection",
  },
  verify: {
    trigger: "Verify deployment",
    title: "Verify deployment",
    submit: "Confirm deployment",
  },
};

function payload(task: Task, fields: FormData): ActionUpdate | AcceptAction {
  const text = (name: string) => String(fields.get(name) ?? "").trim();
  const revision =
    task.mode === "accept" ? task.proposal.revision : task.action.revision;
  if (task.mode === "inspect")
    return { op: task.mode, revision, url: text("url") };
  if (task.mode === "verify")
    return {
      op: task.mode,
      revision,
      publishedAt: new Date(text("publishedAt")).toISOString(),
      confirmation: text("confirmation") || null,
      rollback: fields.has("rollback"),
    };
  const assignment = {
    revision,
    ownerId: text("ownerId"),
    dueDate: text("dueDate") || null,
  };
  if (task.mode === "assign") return { ...assignment, op: task.mode };
  return { ...assignment, scope: text("scope"), criteria: text("criteria") };
}

function Owner({
  assignment,
  action,
}: {
  assignment: Assignment;
  action: TrackedAction | null;
}) {
  const id = useId();
  const members = assignment.members.map((m) => ({
    value: m.id,
    label: m.id === assignment.actorId ? m.name + " (you)" : m.name,
  }));
  const owner = action?.ownerId ?? assignment.actorId;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="grid min-w-0 gap-2">
        <Label htmlFor={id}>Assignee</Label>
        <Select
          name="ownerId"
          required
          items={members}
          defaultValue={members.some((m) => m.value === owner) ? owner : null}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue
              className="min-w-0 truncate"
              placeholder="Choose assignee"
            />
          </SelectTrigger>
          <SelectContent>
            {members.map((m) => (
              <SelectItem key={m.value} value={m.value}>
                <span className="whitespace-normal wrap-anywhere">
                  {m.label}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Label className="grid min-w-0 gap-2">
        Due date
        <Input
          type="date"
          name="dueDate"
          defaultValue={action?.dueDate ?? ""}
        />
      </Label>
    </div>
  );
}

function Publication({ action }: { action: TrackedAction }) {
  const external = action.proposal.findings.some(
    (f) =>
      f.rule === "external_article" && f.destination === action.inspection?.url,
  );
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <>
      <p className="text-[13px] text-muted-foreground">
        Inspect the page again after publishing. The comparison starts when the
        change went live.
      </p>
      <div className="grid min-w-0 gap-1.5">
        <Label className="grid min-w-0 gap-2">
          Published at
          <Input type="datetime-local" step="1" name="publishedAt" required />
        </Label>
        <p className="text-xs text-muted-foreground">Device time · {zone}</p>
      </div>
      {external && (
        <Label className="grid gap-2">
          External confirmation
          <Textarea
            name="confirmation"
            placeholder="How did the publisher confirm the change?"
            required
            maxLength={500}
          />
        </Label>
      )}
      {!!action.deployments.length && (
        <>
          <Label>
            <Checkbox name="rollback" /> Rollback
          </Label>
          <p className="text-[13px] text-muted-foreground">
            Verification ends the previous comparison and preserves its results.
            Start tracking again for this change.
          </p>
        </>
      )}
    </>
  );
}

function Details({ task, close }: { task: Task; close: () => void }) {
  const { pending, error, run } = useMutation();
  const router = useRouter();
  const { submit } = labels[task.mode];
  const proposal =
    task.mode === "accept" ? task.proposal : task.action.proposal;
  const url =
    task.mode === "inspect" || task.mode === "verify"
      ? (task.action.inspection?.directUrl ??
        task.action.inspection?.url ??
        task.action.deployments[0]?.url ??
        proposal.destination)
      : proposal.destination;
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        run(async (send) => {
          const path =
            task.mode === "accept"
              ? task.proposal.id + "/accept"
              : task.action.id;
          await send(
            task.endpoint + "/" + path,
            "POST",
            payload(task, fields),
            actionErrors,
          );
          close();
          if (task.mode === "accept") router.push(task.href);
          else router.refresh();
        });
      }}
    >
      <DetailBody>
        <SheetDescription>
          {task.mode === "verify" ? url : proposal.title}
        </SheetDescription>
        {task.mode === "accept" && (
          <>
            {proposal.level !== "action" && (
              <p className="text-[13px] text-chart-4">
                Evidence is limited. Verify the finding before making changes.
              </p>
            )}
            <Label className="grid gap-2">
              Scope
              <Textarea
                name="scope"
                maxLength={500}
                required
                placeholder="Which page will you change, and how?"
              />
            </Label>
            <Label className="grid gap-2">
              Success criteria
              <Textarea
                name="criteria"
                maxLength={500}
                required
                placeholder="What result would count as success?"
              />
            </Label>
          </>
        )}
        {(task.mode === "accept" || task.mode === "assign") && (
          <Owner
            assignment={task.assignment}
            action={task.mode === "assign" ? task.action : null}
          />
        )}
        {task.mode === "accept" && (
          <p className="text-[13px] text-muted-foreground">
            Acceptance saves these questions, pages and evidence. Tracking
            starts separately after you verify publication.
          </p>
        )}
        {task.mode === "inspect" && (
          <>
            <Label className="grid min-w-0 gap-2">
              Page URL
              <Input
                name="url"
                type="url"
                maxLength={2048}
                required
                defaultValue={url ?? ""}
                placeholder="https://example.com/page"
              />
            </Label>
            <p className="text-[13px] text-muted-foreground">
              Inspect the same URL before and after publication. For a new page,
              inspect the intended URL while it still returns a missing page.
            </p>
          </>
        )}
        {task.mode === "verify" && <Publication action={task.action} />}
      </DetailBody>
      <SheetFooter className="shrink-0 flex-row flex-wrap justify-end border-t px-5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-7">
        {error && (
          <p role="alert" className="w-full text-destructive">
            {error}
          </p>
        )}
        <SheetClose
          render={<Button type="button" variant="outline" disabled={pending} />}
        >
          Cancel
        </SheetClose>
        <Button type="submit" disabled={pending}>
          {pending && <LoaderCircle className="motion-safe:animate-spin" />}
          {submit}
        </Button>
      </SheetFooter>
    </form>
  );
}

export function ActionForm(task: Task) {
  const [open, setOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const primary = task.mode === "accept" || task.mode === "verify";
  return (
    <DetailSheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={<Button variant={primary ? "default" : "outline"} size="sm" />}
      >
        {labels[task.mode].trigger}
      </SheetTrigger>
      <DetailContent initialFocus={heading}>
        <DetailHeader>
          <SheetTitle ref={heading} tabIndex={-1}>
            {labels[task.mode].title}
          </SheetTitle>
        </DetailHeader>
        <Details task={task} close={() => setOpen(false)} />
      </DetailContent>
    </DetailSheet>
  );
}
