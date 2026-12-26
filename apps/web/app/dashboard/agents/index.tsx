import { redirect } from "next/navigation";
import { Cable } from "lucide-react";
import type { Project } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { request } from "../api";
import { time } from "../providers/format";
import { Revoke, Setup } from "./actions";

type Connection = {
  id: string;
  clientName: string;
  resource: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

type Activity = {
  clientName: string;
  operation: string;
  status: number;
  createdAt: string;
};

export async function Agents({
  project,
  workspaceId,
}: {
  project: Project;
  workspaceId: string;
}) {
  const scope = { workspaceId, projectId: project.id };
  const response = await request(
    "/api/v1/agents?" + new URLSearchParams(scope),
  );
  if (!response) redirect("/");
  if (!response.ok)
    return (
      <p role="alert">
        Unable to load agent connections. Refresh to try again.
      </p>
    );
  const { grants, activity }: { grants: Connection[]; activity: Activity[] } =
    await response.json();
  const now = new Date().getTime();

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <header className="grid gap-1">
        <h1>Agents</h1>
        <p className="text-[13px] text-muted-foreground">
          Connect a client to {project.name} and choose what it can access.
        </p>
      </header>
      <Setup />
      <section className="grid min-w-0 grid-cols-1 gap-3">
        <h2>Connections</h2>
        <Card className="gap-0 divide-y py-0">
          {!grants.length && (
            <p className="flex items-center gap-2 p-5 text-[13px] text-muted-foreground">
              <Cable size={16} aria-hidden />
              No clients connected to {project.name} yet.
            </p>
          )}
          {grants.map((grant) => {
            const status = grant.revokedAt
              ? "Revoked"
              : Date.parse(grant.expiresAt) <= now
                ? "Expired"
                : "Active";
            const access = [
              "Read project",
              ...(grant.scopes.includes("editorial")
                ? [
                    "Edit, verify and approve drafts, discard them and change review preferences",
                  ]
                : []),
              ...(grant.scopes.includes("writer")
                ? [
                    "Read and submit articles and answer delegated writing tasks",
                  ]
                : []),
              ...(grant.scopes.includes("prompts")
                ? ["Create draft prompts"]
                : []),
              ...(grant.scopes.includes("checks")
                ? ["Run checks with project keys"]
                : []),
              ...(grant.scopes.includes("research")
                ? ["Run one-time AI and keyword research"]
                : []),
              ...(grant.scopes.includes("suggestions")
                ? ["Propose article ideas"]
                : []),
              ...(grant.scopes.includes("keywords")
                ? ["Track keywords and run DataForSEO research"]
                : []),
            ];
            return (
              <div
                key={grant.id}
                className="flex flex-wrap items-center justify-between gap-3 p-5"
              >
                <div className="grid min-w-0 gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>
                      <bdi>{grant.clientName}</bdi>
                    </strong>
                    <Badge
                      variant="secondary"
                      className={
                        status === "Active"
                          ? "text-chart-3"
                          : "text-muted-foreground"
                      }
                    >
                      {status}
                    </Badge>
                  </div>
                  <p className="text-[13px]">
                    {grant.resource.endsWith("/api/mcp") ? "MCP" : "REST API"} ·{" "}
                    {access.join(" · ")}
                  </p>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {grant.lastUsedAt
                      ? "Last used " + time(grant.lastUsedAt)
                      : "Connected " + time(grant.createdAt)}
                    {" · "}
                    {grant.revokedAt
                      ? "Revoked " + time(grant.revokedAt)
                      : (status === "Active" ? "Expires " : "Expired ") +
                        time(grant.expiresAt)}
                  </p>
                </div>
                {status === "Active" && (
                  <Revoke {...scope} id={grant.id} name={grant.clientName} />
                )}
              </div>
            );
          })}
        </Card>
      </section>
      {!!activity.length && (
        <section className="grid min-w-0 grid-cols-1 gap-3">
          <h2>Recent activity</h2>
          <Card className="gap-0 divide-y py-0">
            {activity.map((item, index) => (
              <div
                key={index}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-[13px]"
              >
                <code className="text-xs">{item.operation}</code>
                <bdi className="text-muted-foreground">{item.clientName}</bdi>
                <div className="ml-auto flex flex-wrap items-center gap-3">
                  <time
                    dateTime={item.createdAt}
                    className="text-xs text-muted-foreground"
                  >
                    {time(item.createdAt)}
                  </time>
                  <Badge
                    variant={item.status >= 400 ? "destructive" : "outline"}
                  >
                    HTTP {item.status}
                  </Badge>
                </div>
              </div>
            ))}
          </Card>
        </section>
      )}
    </div>
  );
}
