"use client";

import {
  googlePropertiesList,
  setupProperty,
  googleServiceName,
  type GoogleGrant,
  type GoogleLink,
  type GoogleProperty,
  type GoogleService,
  type GoogleStatus,
  type Project,
} from "@repo/contracts";
import {
  ArrowRight,
  ChartColumn,
  LoaderCircle,
  RefreshCw,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "../modal";
import { workspacePath } from "../paths";
import { useRefresh } from "../refresh";
import { AccessForm, PropertyForm, RevokeAccess } from "./forms";
import { PropertySetup, SitemapStatus } from "./search-setup";
import {
  SyncDetails,
  SyncStatus,
  failureText,
  importing,
  propertyName,
  serviceNames,
} from "./status";

type Panel =
  | { title: "Connect Google"; services: GoogleService[] }
  | {
      title: "Choose property";
      service: GoogleService;
      grantId: string;
      properties: GoogleProperty[] | null;
    }
  | { title: "Unlink property"; link: GoogleLink }
  | { title: "Revoke access"; grant: GoogleGrant };

const unavailable =
  "Google reporting is unavailable. Ask your administrator to configure the Google connection.";
const errors: Record<string, string> = {
  GOOGLE_RECONNECT: failureText.reconnect,
  GOOGLE_GRANT_SHARED:
    "This account is used by other projects. Unlink just this property or ask an administrator to review access.",
  GOOGLE_LINKS_CHANGED:
    "Connections changed. Review the affected projects and try again.",
  GOOGLE_SYNC_PENDING: "An import is already in progress.",
  GOOGLE_QUOTA: "Google’s request limit was reached. Try again later.",
  GOOGLE_FORBIDDEN: failureText.forbidden,
  GOOGLE_RETRY: "Google is temporarily unavailable. Try again later.",
  GOOGLE_INVALID: "Check the account and property selection and try again.",
  GOOGLE_UNAVAILABLE: unavailable,
};

function callbackMessage(result: string | undefined) {
  switch (result) {
    case "connected":
      return "Google account connected. Choose a property for each service you want to import.";
    case "partial":
      return "Google approved only some of the requested permissions. Connect again to add the other service.";
    case "denied":
      return "Google access was declined. Connect again to grant read-only access.";
    case "expired":
      return "The connection request expired. Connect again to continue.";
    case "failed":
      return "Google could not connect. Check your account permissions and try again.";
    default:
      return "";
  }
}

function accountsFor(grants: GoogleGrant[], service: GoogleService) {
  return grants.filter((g) => !g.reconnect && g.services.includes(service));
}

export function GoogleConnections({
  workspaceId,
  status,
  project: { name: project, id: projectId },
  result,
  setup = false,
}: {
  workspaceId: string;
  status: GoogleStatus;
  project: Project;
  result?: string;
  setup?: boolean;
}) {
  const endpoint =
    workspacePath(workspaceId) + "/projects/" + projectId + "/google/";
  const synced = status.links.filter((link) => link.from && link.to);
  const to = synced.map((link) => link.to!).sort()[0];
  const from =
    to &&
    [
      ...synced.map((link) => link.from!),
      new Date(Date.parse(to) - 29 * 86400000).toISOString().slice(0, 10),
    ]
      .sort()
      .at(-1);
  const traffic =
    "/sources?" +
    new URLSearchParams({
      workspace: workspaceId,
      project: projectId,
      view: "traffic",
      cohort: "all",
      ...(from && to && from <= to && { from, to }),
      ...(synced.length === 1 && { timeZone: synced[0]!.property.timeZone }),
    });
  const router = useRouter();
  const [pending, start] = useTransition();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState(
    result === "connected" && !setup ? callbackMessage(result) : "",
  );
  const [error, setError] = useState(
    result === "connected" ? "" : callbackMessage(result),
  );
  const { configured, grants, links, siteUrl } = status;
  const search = links.find((link) => link.property.service === "search");
  const accounts = accountsFor(grants, "search");
  useRefresh(!pending && !panel && links.some(importing), 6000);

  function open(next: Panel | null) {
    setNotice("");
    setError("");
    setPanel(next);
  }

  function request(
    resource: string,
    body: object | null,
    success: string | ((data: unknown) => void),
  ) {
    setError("");
    setNotice("");
    start(async () => {
      try {
        const response = await fetch(resource, {
          method: body ? "POST" : "GET",
          headers: body ? { "Content-Type": "application/json" } : undefined,
          body: body ? JSON.stringify(body) : undefined,
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(30000),
        });
        if (response.status === 401) return window.location.reload();
        const data = await response.json();
        if (!response.ok) {
          const message =
            errors[data.code] ??
            "Access or project details changed. Check your connection and try again.";
          if (response.status === 409) {
            setPanel(null);
            router.refresh();
          }
          setError(message);
          return;
        }
        if (typeof success === "function") return success(data);
        setPanel(null);
        setNotice(success);
        router.refresh();
      } catch {
        setError(
          "Could not confirm the request. Refresh to check your connection.",
        );
      }
    });
  }

  function discover(service: GoogleService, grantId: string) {
    const selection = { title: "Choose property", service, grantId } as const;
    open({ ...selection, properties: null });
    request(
      endpoint + "properties?" + new URLSearchParams({ service, grantId }),
      null,
      (data) => {
        setPanel({
          ...selection,
          properties: googlePropertiesList.parse(data),
        });
      },
    );
  }

  const message = error ? (
    <p role="alert">{error}</p>
  ) : pending ? (
    <p role="status" className="flex items-center gap-2">
      <LoaderCircle size={14} className="motion-safe:animate-spin" /> Contacting
      Google…
    </p>
  ) : null;

  return (
    <div className="grid min-w-0 gap-6">
      {!setup && (
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <h1>Google connections</h1>
            <p className="text-[13px] text-muted-foreground">
              Reporting for {project}. Google sign-in stays separate.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {links.some((l) => l.property.service === "search") && (
              <Link
                href={
                  "/dashboard?workspace=" +
                  workspaceId +
                  "&project=" +
                  projectId +
                  "&view=search"
                }
                prefetch={false}
                className={buttonVariants({ variant: "outline" })}
              >
                Google Search <ArrowRight />
              </Link>
            )}
            {links.length > 0 && (
              <Link
                href={traffic}
                prefetch={false}
                className={buttonVariants({ variant: "outline" })}
              >
                View traffic <ArrowRight />
              </Link>
            )}
          </div>
        </header>
      )}
      {!configured && <p role="alert">{unavailable}</p>}
      {!panel && message}
      {notice && <p role="status">{notice}</p>}
      <fieldset
        disabled={pending}
        className="grid min-w-0 gap-6"
        aria-busy={pending}
      >
        <Card className="gap-0 divide-y py-0">
          {googleServiceName.options.map((service) => {
            const Icon = service === "search" ? Search : ChartColumn;
            const account = accountsFor(grants, service)[0];
            const link = links.find(
              (item) => item.property.service === service,
            );
            const owner = grants.find((grant) => grant.id === link?.grantId);
            return (
              <section
                key={service}
                aria-label={serviceNames[service]}
                className="flex flex-wrap items-center justify-between gap-4 p-5"
              >
                <div className="flex min-w-0 flex-[1_1_280px] gap-3">
                  <Icon
                    size={19}
                    aria-hidden
                    className="mt-0.5 shrink-0 text-muted-foreground"
                  />
                  <div className="grid min-w-0 gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2>{serviceNames[service]}</h2>
                      {link && <SyncStatus link={link} />}
                    </div>
                    {link ? (
                      <>
                        <p>{propertyName(link.property)}</p>
                        {owner && (
                          <p className="text-[13px] text-muted-foreground">
                            {owner.email}
                          </p>
                        )}
                        <SyncDetails link={link} />
                      </>
                    ) : (
                      <p className="text-[13px] text-muted-foreground">
                        {service === "search"
                          ? "See where your pages appear in Google Search."
                          : "Compare landing pages, referrals and key events."}
                      </p>
                    )}
                  </div>
                </div>
                {link ? (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      variant="outline"
                      disabled={
                        !configured ||
                        importing(link) ||
                        link.error === "reconnect"
                      }
                      onClick={() =>
                        request(
                          endpoint + "sync",
                          { linkId: link.id },
                          "Import requested.",
                        )
                      }
                    >
                      <RefreshCw /> Sync now
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => open({ title: "Unlink property", link })}
                    >
                      Unlink
                    </Button>
                  </div>
                ) : account ? (
                  <Button
                    variant="outline"
                    disabled={!configured}
                    onClick={() => discover(service, account.id)}
                  >
                    Choose property
                  </Button>
                ) : grants.length > 0 ? (
                  <Button
                    variant="outline"
                    disabled={!configured}
                    onClick={() =>
                      open({ title: "Connect Google", services: [service] })
                    }
                  >
                    Connect {serviceNames[service]}
                  </Button>
                ) : null}
              </section>
            );
          })}
        </Card>
        {configured &&
          siteUrl &&
          search &&
          setupProperty(siteUrl, search.property) &&
          accounts.some((g) => g.id === search.grantId) && (
            <SitemapStatus
              key={search.id}
              endpoint={endpoint}
              linkId={search.id}
            />
          )}
        {configured && siteUrl && !search && accounts.length > 0 && (
          <PropertySetup
            key={siteUrl}
            endpoint={endpoint}
            siteUrl={siteUrl}
            accounts={accounts}
            setupEnabled={!!status.setupEnabled}
          />
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2>Google accounts</h2>
            <p className="mt-1 text-[13px] text-muted-foreground">
              Only linked properties share reports with project members.
            </p>
          </div>
          <Button
            disabled={!configured}
            variant={grants.length ? "outline" : "default"}
            onClick={() =>
              open({
                title: "Connect Google",
                services: setup ? ["search"] : [],
              })
            }
          >
            Connect Google
          </Button>
        </div>
        {grants.length > 0 && (
          <ul className="-mt-2 divide-y border-t">
            {grants.map((grant) => (
              <li
                className="flex flex-wrap items-center justify-between gap-3 py-4"
                key={grant.id}
              >
                <div>
                  <strong>{grant.email}</strong>
                  <p className="text-[13px] text-muted-foreground">
                    {grant.services.map((s) => serviceNames[s]).join(" · ")}
                    {grant.setupAccess && " · Setup access"}
                  </p>
                  {!grant.canRevoke && (
                    <p className="text-[13px] text-muted-foreground">
                      You can unlink this project. Other connections share this
                      access.
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {grant.reconnect && (
                    <Button
                      disabled={!configured}
                      variant="outline"
                      onClick={() =>
                        open({
                          title: "Connect Google",
                          services: grant.services,
                        })
                      }
                    >
                      Reconnect
                    </Button>
                  )}
                  {grant.canRevoke && (
                    <Button
                      disabled={!configured}
                      variant="ghost"
                      className="text-destructive"
                      onClick={() => open({ title: "Revoke access", grant })}
                    >
                      Revoke access
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      {panel && (
        <Modal
          confirmation={
            panel.title === "Unlink property" || panel.title === "Revoke access"
          }
          title={panel.title}
          pending={pending}
          close={() => open(null)}
        >
          <fieldset
            disabled={pending}
            className="grid min-w-0 gap-4"
            aria-busy={pending}
          >
            {panel.title === "Connect Google" && (
              <AccessForm
                initial={panel.services}
                setupEnabled={!!status.setupEnabled}
                authorize={(services, setupAccess) =>
                  request(
                    "/api/integrations/google/authorize",
                    {
                      workspaceId,
                      projectId,
                      services,
                      ...(setup && { setup }),
                      ...(setupAccess && { setupAccess }),
                    },
                    (data) => {
                      if (
                        !data ||
                        typeof data !== "object" ||
                        !("url" in data) ||
                        typeof data.url !== "string" ||
                        new URL(data.url).origin !==
                          "https://accounts.google.com"
                      )
                        throw new Error();
                      window.location.assign(data.url);
                    },
                  )
                }
              />
            )}
            {panel.title === "Choose property" && (
              <PropertyForm
                setup={setup}
                key={panel.grantId}
                accounts={accountsFor(grants, panel.service)}
                grantId={panel.grantId}
                properties={panel.properties}
                project={project}
                service={panel.service}
                siteUrl={siteUrl}
                discover={(id) => discover(panel.service, id)}
                link={(property) =>
                  request(
                    endpoint + "link",
                    { grantId: panel.grantId, property },
                    "Property linked. Check the sync status for progress.",
                  )
                }
              />
            )}
            {panel.title === "Unlink property" && (
              <>
                <p>
                  Stop importing{" "}
                  <strong>{propertyName(panel.link.property)}</strong> for{" "}
                  {project}? Other projects and your Google account access stay
                  connected.
                </p>
                <Button
                  variant="destructive"
                  onClick={() =>
                    request(
                      endpoint + "unlink",
                      { linkId: panel.link.id },
                      "Property unlinked.",
                    )
                  }
                >
                  Unlink property
                </Button>
              </>
            )}
            {panel.title === "Revoke access" && (
              <RevokeAccess
                grant={panel.grant}
                confirm={() =>
                  request(
                    endpoint + "revoke",
                    {
                      grantId: panel.grant.id,
                      confirmedLinkIds: panel.grant.affected.map(
                        (item) => item.linkId,
                      ),
                    },
                    (result) => {
                      setPanel(null);
                      setNotice(
                        result &&
                          typeof result === "object" &&
                          "revoked" in result &&
                          result.revoked
                          ? "Google reporting access revoked."
                          : "Pedicule removed this connection. Google did not confirm revocation. Remove Pedicule in your Google Account under Third-party connections.",
                      );
                      router.refresh();
                    },
                  )
                }
              />
            )}
            {message}
          </fieldset>
        </Modal>
      )}
    </div>
  );
}
