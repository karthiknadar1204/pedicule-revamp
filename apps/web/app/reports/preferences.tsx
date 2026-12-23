"use client";

import {
  can,
  notificationSettings,
  type NotificationDashboard,
  type NotificationSettings,
  type Project,
  type Workspace,
} from "@repo/contracts";
import { Clock3, Mail, MessagesSquare } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { useMutation } from "../dashboard/mutation";
import { SlackConnection } from "./slack";

type Props = {
  scope: "project" | "workspace";
  endpoint: string;
  base: string;
  data: Omit<NotificationDashboard, "reports" | "alerts" | "deliveries">;
  project: Project;
  workspace: Workspace;
  result: string | undefined;
};

const frequencies = [
  { value: "off", label: "Off" },
  { value: "immediate", label: "After each group of checks" },
  { value: "daily", label: "Daily digest" },
  { value: "weekly", label: "Weekly digest" },
] as const;
const zones = ["UTC", ...Intl.supportedValuesOf("timeZone")];

function slackNotice(result: string | undefined) {
  switch (result) {
    case "connected":
      return "Slack connected. Enable Slack below to receive updates.";
    case "denied":
      return "Slack did not grant access.";
    case "failed":
      return "Could not connect Slack. Check your permissions and try again.";
    case "expired":
      return "The Slack request expired. Connect again to continue.";
  }
}

export function Preferences({
  scope,
  endpoint,
  base,
  data,
  project,
  workspace,
  result,
}: Props) {
  const router = useRouter();
  const { run, pending, error } = useMutation();
  const inProject = scope === "project";
  const initial = inProject ? (data.project ?? data.workspace) : data.workspace;
  const [settings, setSettings] = useState(initial);
  const [notice, setNotice] = useState("");
  const callback =
    result === "connected" && !data.slackTeam ? null : slackNotice(result);
  function change(fields: Partial<NotificationSettings>) {
    setSettings({ ...settings, ...fields });
    setNotice("");
  }
  function save(next: NotificationSettings | null, message: string) {
    setNotice("");
    run(async (send) => {
      if (next && !notificationSettings.safeParse(next).success)
        throw new Error(
          "Check your time zone and choose different start and end times for quiet hours.",
        );
      await send(endpoint + "/settings", "POST", { scope, settings: next });
      setSettings(next ?? data.workspace);
      router.refresh();
      setNotice(message);
    });
  }
  const quiet = settings.quietStart !== null;
  return (
    <form
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        save(
          settings,
          inProject
            ? "Project preferences saved."
            : "Workspace defaults saved.",
        );
      }}
    >
      <div className="grid gap-2">
        <nav aria-label="Preference scope" className="flex flex-wrap gap-2">
          <Link
            prefetch={false}
            href={base}
            aria-current={inProject ? "page" : undefined}
            className={buttonVariants({
              variant: inProject ? "secondary" : "ghost",
              size: "sm",
            })}
          >
            This project
          </Link>
          <Link
            prefetch={false}
            href={base + "&scope=workspace"}
            aria-current={!inProject ? "page" : undefined}
            className={buttonVariants({
              variant: !inProject ? "secondary" : "ghost",
              size: "sm",
            })}
          >
            Workspace defaults
          </Link>
        </nav>
        <p className="text-[13px] text-muted-foreground">
          {inProject
            ? data.project
              ? "You have custom settings for " + project.name + "."
              : project.name +
                " uses your workspace defaults. Saving changes here overrides them for this project."
            : "These are your personal defaults for " +
              workspace.name +
              ". Projects with custom settings keep them."}
        </p>
      </div>
      {callback && <p role="status">{callback}</p>}
      <fieldset
        disabled={pending}
        className="grid min-w-0 grid-cols-1 items-start gap-5 lg:grid-cols-2"
      >
        <Card>
          <CardHeader>
            <CardTitle>Delivery channels</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-5">
            <div className="grid gap-1.5">
              <Label
                htmlFor="notify-email"
                className="cursor-pointer leading-snug"
              >
                <Checkbox
                  id="notify-email"
                  aria-label="Email"
                  checked={settings.email}
                  onCheckedChange={(email) => change({ email })}
                />
                <Mail className="size-4 text-muted-foreground" aria-hidden />
                Email
              </Label>
              <p className="pl-6 text-[13px] text-muted-foreground">
                {data.email}
              </p>
              {!data.emailAvailable && (
                <p className="pl-6 text-xs text-chart-4">
                  Email delivery is not configured on this server.
                </p>
              )}
            </div>
            <div className="grid gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label
                  htmlFor="notify-slack"
                  className="cursor-pointer leading-snug"
                >
                  <Checkbox
                    id="notify-slack"
                    aria-label="Slack"
                    checked={settings.slack}
                    onCheckedChange={(slack) => change({ slack })}
                  />
                  <MessagesSquare
                    className="size-4 text-muted-foreground"
                    aria-hidden
                  />
                  Slack
                </Label>
                {inProject &&
                  data.slackAvailable &&
                  can(workspace.role, "connections.manage") && (
                    <SlackConnection
                      workspaceId={workspace.id}
                      projectId={project.id}
                      team={data.slackTeam}
                    />
                  )}
              </div>
              <p className="pl-6 text-[13px] text-muted-foreground">
                {!data.slackAvailable
                  ? "Slack is not configured on this server."
                  : !inProject
                    ? "Available on projects connected to Slack."
                    : data.slackTeam
                      ? "Connected to " + data.slackTeam
                      : "A project administrator can connect Slack."}
              </p>
            </div>
            <Separator />
            <div className="grid gap-2">
              <Label htmlFor="report-frequency">Report frequency</Label>
              <Select
                items={frequencies}
                value={settings.frequency}
                onValueChange={(frequency) =>
                  frequency && change({ frequency })
                }
              >
                <SelectTrigger id="report-frequency" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {frequencies.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {(settings.frequency === "daily" ||
                settings.frequency === "weekly") && (
                <p className="text-xs text-muted-foreground">
                  After midnight{" "}
                  {settings.frequency === "weekly" ? "on Mondays " : ""}in your
                  time zone.
                </p>
              )}
            </div>
            <Label
              htmlFor="notify-alerts"
              className="cursor-pointer leading-snug"
            >
              <Checkbox
                id="notify-alerts"
                aria-label="Send performance and collection alerts"
                checked={settings.alerts}
                onCheckedChange={(alerts) => change({ alerts })}
              />
              Send performance and collection alerts
            </Label>
            <div className="grid gap-2">
              <Label htmlFor="drop" className="leading-snug">
                Minimum decline in percentage points
              </Label>
              <Input
                className="w-24"
                id="drop"
                type="number"
                min={15}
                max={100}
                step={1}
                required
                value={settings.threshold || ""}
                onChange={(event) =>
                  change({ threshold: Number(event.target.value) })
                }
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                A decline must exceed this threshold and the expected variation.
                Collection failures are tracked separately.
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Delivery times</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-5">
            <div className="grid gap-2">
              <Label htmlFor="zone">Time zone</Label>
              <Combobox
                items={zones}
                value={settings.timeZone}
                onValueChange={(timeZone) => timeZone && change({ timeZone })}
                autoHighlight
              >
                <ComboboxInput id="zone" placeholder="Find a time zone" />
                <ComboboxContent>
                  <ComboboxEmpty>No matching time zone</ComboboxEmpty>
                  <ComboboxList>
                    {(zone: string) => (
                      <ComboboxItem key={zone} value={zone}>
                        {zone}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
            </div>
            <Label htmlFor="quiet" className="cursor-pointer leading-snug">
              <Checkbox
                id="quiet"
                aria-label="Quiet hours"
                checked={quiet}
                onCheckedChange={(enabled) =>
                  change(
                    enabled
                      ? { quietStart: "22:00", quietEnd: "08:00" }
                      : { quietStart: null, quietEnd: null },
                  )
                }
              />
              <Clock3 aria-hidden className="size-4 text-muted-foreground" />
              Quiet hours
            </Label>
            {quiet && (
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="from">Starts at</Label>
                  <Input
                    type="time"
                    required
                    id="from"
                    value={settings.quietStart ?? ""}
                    onChange={(e) => change({ quietStart: e.target.value })}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="to">Ends at</Label>
                  <Input
                    type="time"
                    required
                    id="to"
                    value={settings.quietEnd ?? ""}
                    onChange={(e) => change({ quietEnd: e.target.value })}
                  />
                </div>
              </div>
            )}
            <p className="text-[13px] text-muted-foreground">
              Reports and alerts wait until quiet hours end, including reports
              you request manually.
            </p>
          </CardContent>
        </Card>
      </fieldset>
      {(settings.alerts || settings.frequency !== "off") &&
        !settings.email &&
        !settings.slack && (
          <p className="text-[13px] text-chart-4">
            Choose a delivery channel to receive updates.
          </p>
        )}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={pending} type="submit">
          Save preferences
        </Button>
        {inProject && data.project && (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => save(null, "Using workspace defaults.")}
          >
            Use workspace defaults
          </Button>
        )}
        {(initial.email || initial.slack) && (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() =>
              save(
                {
                  ...initial,
                  email: false,
                  slack: false,
                  frequency: "off",
                  alerts: false,
                },
                "Notifications turned off.",
              )
            }
          >
            Turn off notifications
          </Button>
        )}
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : (
          notice &&
          !pending && (
            <p role="status" className="text-chart-3">
              {notice}
            </p>
          )
        )}
      </div>
    </form>
  );
}
