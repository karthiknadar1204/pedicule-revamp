"use client";

import { useState } from "react";
import { Check, LoaderCircle } from "lucide-react";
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

type ProjectChoice = {
  workspaceId: string;
  projectId: string;
  projectName: string;
  workspaceName: string;
};

export type Consent = {
  kind: "access";
  clientName: string;
  resource: string;
  redirectUri: string;
  scopes: string[];
  projects: ProjectChoice[];
};

function projectLabel(project: ProjectChoice) {
  return project.workspaceName + " / " + project.projectName;
}

const extraScopes = [
  {
    name: "editorial",
    label:
      "Read, edit, verify, approve and discard drafts and change review preferences. Verification can charge your AI keys. Automatic approval applies to future drafts.",
  },
  {
    name: "writer",
    label:
      "Read drafts and sources, answer delegated tasks and submit articles on approved topics. Research and illustration can charge your project keys.",
  },
  {
    name: "suggestions",
    label:
      "Propose article ideas for your approval. Only you can approve or reorder them.",
  },
  {
    name: "research",
    label:
      "Start individual research runs that can save ideas and charge your AI and DataForSEO keys. Scheduling stays under your control.",
  },
  {
    name: "keywords",
    label:
      "Track keywords, request Google suggestions and run paid DataForSEO research with your key. New tracked terms join any active schedule.",
  },
  { name: "prompts", label: "Create draft buyer questions" },
  {
    name: "checks",
    label:
      "Run checks using your project keys. Your providers charge you directly.",
  },
];

function AccessDetails({
  consent,
  selected,
  select,
  scopes,
  setScopes,
}: {
  consent: Consent;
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
          Read project data, questions, answers, reports and the content queue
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

export function Authorize({
  request,
  consent,
  email,
}: {
  request: string;
  consent: Consent;
  email: string;
}) {
  const [selected, select] = useState<ProjectChoice | undefined>(
    consent.projects.length === 1 ? consent.projects[0] : undefined,
  );
  const [scopes, setScopes] = useState(["read"]);
  const { run, pending, error } = useMutation();
  function resolve(allow: boolean) {
    run(async (send) => {
      const response = await send("/api/v1/agents/consent", "POST", {
        request,
        workspaceId: selected?.workspaceId ?? null,
        projectId: selected?.projectId ?? null,
        allow,
        scopes: allow ? scopes : [],
      });
      const result = await response.json();
      const redirect = new URL(result.redirect);
      const expected = new URL(consent.redirectUri);
      if (
        redirect.origin !== expected.origin ||
        redirect.pathname !== expected.pathname
      )
        throw new Error("This request has an unexpected callback address.");
      return window.location.replace(redirect.href);
    });
  }
  return (
    <>
      <header className="grid gap-1">
        <p className="text-[13px] text-muted-foreground">
          Signed in as {email}
        </p>
        <h1>Connect this client?</h1>
        <p className="text-muted-foreground">
          <strong className="text-foreground">
            <bdi>{consent.clientName}</bdi>
          </strong>
          {" wants access through " +
            (consent.resource.endsWith("/api/mcp") ? "MCP." : "the REST API.")}
        </p>
      </header>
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
      <Separator />
      {error && (
        <p role="alert" className="text-destructive">
          {error}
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
        <Button disabled={pending || !selected} onClick={() => resolve(true)}>
          {pending && <LoaderCircle className="motion-safe:animate-spin" />}
          Allow access
        </Button>
      </div>
    </>
  );
}
