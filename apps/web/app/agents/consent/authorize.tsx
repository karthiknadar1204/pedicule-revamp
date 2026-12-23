"use client";

import { useEffect, useState } from "react";
import { Check, CircleCheck, LoaderCircle } from "lucide-react";
import type { SpendQuote } from "@repo/contracts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { useMutation } from "../../dashboard/mutation";
import { distinguishNames } from "../../dashboard/paths";
import { payers, time, usd } from "../../dashboard/providers/format";

type ProjectChoice = {
  workspaceId: string;
  projectId: string;
  projectName: string;
  workspaceName: string;
};

type Access = {
  kind: "access";
  clientName: string;
  resource: string;
  redirectUri: string;
  scopes: string[];
  projects: ProjectChoice[];
};

export type Consent =
  | Access
  | ({ kind: "check"; clientName: string; quote: SpendQuote } & ProjectChoice);

function projectLabel(project: ProjectChoice) {
  return project.workspaceName + " / " + project.projectName;
}

const extraScopes = [
  { name: "prompts", label: "Create draft buyer questions" },
  {
    name: "drafts",
    label: "Submit article drafts without spending or publishing access",
  },
  {
    name: "checks",
    label: "Request paid checks with your approval for each quote",
  },
];

function AccessDetails({
  consent,
  selected,
  select,
  scopes,
  setScopes,
}: {
  consent: Access;
  selected: ProjectChoice | undefined;
  select: (item: ProjectChoice) => void;
  scopes: string[];
  setScopes: (scopes: string[]) => void;
}) {
  const options = distinguishNames(
    consent.projects.map((item) => ({
      id: item.projectId,
      name: projectLabel(item),
    })),
  ).map(({ id, name }) => ({ value: id, label: name }));
  return (
    <>
      <div className="grid gap-1 rounded-lg border bg-background p-3 text-[13px]">
        <span className="text-muted-foreground">Client callback address</span>
        <code className="text-xs">
          <bdi>{consent.redirectUri}</bdi>
        </code>
        <p className="text-muted-foreground">
          The client supplies its own name. Only continue if you started this
          request and trust the callback address.
        </p>
      </div>
      {options.length ? (
        <div className="grid min-w-0 grid-cols-1 gap-2">
          <Label htmlFor="project">Workspace and project</Label>
          <Select
            items={options}
            value={selected?.projectId ?? null}
            onValueChange={(value) => {
              const item = consent.projects.find((p) => p.projectId === value);
              if (item) select(item);
            }}
          >
            <SelectTrigger
              id="project"
              className="w-full min-w-0 data-[size=default]:h-9"
            >
              <SelectValue
                placeholder="Select one project"
                className="min-w-0 truncate"
              />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {options.map(({ value, label }) => (
                  <SelectItem key={value} value={value} className="py-2">
                    <span className="whitespace-normal wrap-anywhere">
                      {label}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      ) : (
        <p role="alert">
          You need to own a workspace with a project to grant access.
        </p>
      )}
      <div className="grid gap-3">
        <h2 className="text-sm">Permissions</h2>
        <p className="flex gap-2">
          <Check
            size={16}
            className="mt-0.5 shrink-0 text-chart-3"
            aria-hidden
          />
          Read project data, questions, answers and reports
        </p>
        {extraScopes
          .filter(({ name }) => consent.scopes.includes(name))
          .map(({ name, label }) => (
            <Label className="items-start font-normal leading-5" key={name}>
              <Checkbox
                className="mt-0.5"
                checked={scopes.includes(name)}
                onCheckedChange={(on) =>
                  setScopes(
                    on ? [...scopes, name] : scopes.filter((s) => s !== name),
                  )
                }
              />
              <span>
                {label}{" "}
                <span className="text-muted-foreground">(optional)</span>
              </span>
            </Label>
          ))}
      </div>
      <p className="text-[13px] text-muted-foreground">
        Tokens last one hour. This connection can renew them for up to 30 days.
        Revoke it anytime under Settings → Agents.
      </p>
    </>
  );
}

function CheckDetails({ quote }: { quote: SpendQuote }) {
  return (
    <div className="grid gap-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background px-4 py-3">
        <div>
          <p className="font-medium">Maximum spend · USD</p>
          <p className="text-muted-foreground">
            {payers[quote.plan.funding]} {quote.connectionMask}
          </p>
        </div>
        <strong className="text-xl">{usd(quote.cost.total)}</strong>
      </div>
      <div className="grid gap-1">
        <strong>{quote.products.join(", ")}</strong>
        <p>
          {quote.eligible} eligible of {quote.planned} planned ·{" "}
          {quote.plan.repeats}× · {quote.plan.retries}{" "}
          {quote.plan.retries === 1 ? "retry" : "retries"}
        </p>
        <p>
          {quote.plan.inputTokens} input tokens · {quote.plan.outputTokens}{" "}
          output tokens
        </p>
      </div>
      <ul className="grid gap-2">
        {quote.coverage.map((row) => {
          const target = quote.targets.find((item) => item.id === row.targetId);
          return (
            <li
              key={row.targetId + row.market}
              className="flex justify-between gap-3"
            >
              <div>
                <strong>
                  {target?.assistant} · {row.market}
                </strong>
                <p className="text-muted-foreground">
                  {target?.model} · Search {target?.search ? "on" : "off"} ·{" "}
                  {row.count}×
                </p>
                {row.reason && (
                  <p className="text-muted-foreground">{row.reason}</p>
                )}
              </div>
              <span>{row.reason ? "Excluded" : usd(row.cost.total)}</span>
            </li>
          );
        })}
      </ul>
      <p className="text-muted-foreground">
        This approval applies to one run only and expires{" "}
        {time(quote.expiresAt)}. It grants no recurring access.
      </p>
    </div>
  );
}

export function Authorize({
  request,
  consent,
  email,
}: {
  request: string;
  consent: Consent;
  email: string;
}) {
  const quote = consent.kind === "check" ? consent.quote : null;
  const [selected, select] = useState<ProjectChoice | undefined>(
    consent.kind === "check"
      ? consent
      : consent.projects.length === 1
        ? consent.projects[0]
        : undefined,
  );
  const [scopes, setScopes] = useState(["read"]);
  const [decision, setDecision] = useState<boolean | null>(null);
  const [expired, setExpired] = useState(false);
  const { run, pending, error } = useMutation();
  useEffect(() => {
    if (!quote) return;
    const timer = setTimeout(
      () => setExpired(true),
      Date.parse(quote.expiresAt) - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [quote]);

  function resolve(allow: boolean) {
    run(async (send) => {
      const response = await send(
        "/api/v1/agents/consent",
        "POST",
        {
          request,
          workspaceId: selected?.workspaceId ?? null,
          projectId: selected?.projectId ?? null,
          allow,
          scopes: allow && !quote ? scopes : [],
        },
        {
          QUOTE_EXPIRED:
            "This quote expired. Request a new quote in your client.",
          BUDGET_EXCEEDED: "This run exceeds the available budget.",
        },
      );
      const result = await response.json();
      if (consent.kind === "access") {
        const redirect = new URL(result.redirect);
        const expected = new URL(consent.redirectUri);
        if (
          redirect.origin !== expected.origin ||
          redirect.pathname !== expected.pathname
        )
          throw new Error("This request has an unexpected callback address.");
        return window.location.replace(redirect.href);
      }
      if (!result.done) throw new Error("Could not confirm the decision.");
      setDecision(allow);
    });
  }

  if (decision !== null)
    return (
      <>
        <CircleCheck className="text-chart-3" />
        <h1>{decision ? "Quote approved" : "Quote declined"}</h1>
        <p className="text-muted-foreground">
          You can close this tab and return to <bdi>{consent.clientName}</bdi>.
        </p>
      </>
    );

  return (
    <>
      <header className="grid gap-1">
        <p className="text-[13px] text-muted-foreground">
          Signed in as {email}
        </p>
        <h1>{quote ? "Approve a one-time check?" : "Connect this client?"}</h1>
        <p className="text-muted-foreground">
          <strong className="text-foreground">
            <bdi>{consent.clientName}</bdi>
          </strong>
          {consent.kind === "check"
            ? " requested a check for " + projectLabel(consent) + "."
            : " wants access through " +
              (consent.resource.endsWith("/api/mcp")
                ? "MCP."
                : "the REST API.")}
        </p>
      </header>
      {consent.kind === "access" ? (
        <fieldset disabled={pending} className="grid min-w-0 grid-cols-1 gap-5">
          <AccessDetails
            consent={consent}
            selected={selected}
            select={(item) => {
              select(item);
              setScopes(["read"]);
            }}
            scopes={scopes}
            setScopes={setScopes}
          />
        </fieldset>
      ) : (
        <CheckDetails quote={consent.quote} />
      )}
      <Separator />
      {(error || expired) && (
        <p role="alert" className="text-destructive">
          {expired
            ? "This quote expired. Request a new quote in your client."
            : error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => resolve(false)}
        >
          Deny
        </Button>
        <Button
          disabled={pending || !selected || expired}
          onClick={() => resolve(true)}
        >
          {pending && <LoaderCircle className="motion-safe:animate-spin" />}
          {quote ? "Approve up to " + usd(quote.cost.total) : "Allow access"}
        </Button>
      </div>
    </>
  );
}
