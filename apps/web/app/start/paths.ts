import type { SetupState, SetupSummary } from "@repo/contracts";
import { workspacePath } from "../dashboard/paths";

export function setupPath(
  site: Pick<SetupSummary, "workspaceId" | "projectId">,
  step?: SetupState["step"],
) {
  return (
    "/start?" +
    new URLSearchParams({
      workspace: site.workspaceId,
      project: site.projectId,
      ...(step && { step }),
    })
  );
}

export function projectAPI(site: SetupSummary) {
  return workspacePath(site.workspaceId) + "/projects/" + site.projectId;
}

export const steps = [
  {
    id: "website",
    label: "Website",
    title: "Your website",
    detail:
      "Check the business and market we detected. Verify ownership to start the full scan.",
  },
  {
    id: "github",
    label: "GitHub",
    title: "Connect GitHub",
    detail:
      "Select the repository that serves your website. You control which repositories the app can access.",
  },
  {
    id: "google",
    label: "Google",
    title: "Connect Google",
    detail:
      "Use the Search Console property for this site. Analytics is optional. Both connections are read-only.",
  },
  {
    id: "providers",
    label: "Providers",
    title: "Connect providers",
    detail:
      "Use your own keys for AI and keyword research. Existing verified project keys are reused.",
  },
  {
    id: "activate",
    label: "Activate",
    title: "Enable automation",
    detail: "Check your connections and choose how articles reach your site.",
  },
] as const;
