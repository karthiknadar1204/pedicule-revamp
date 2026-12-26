import { can, type Project, type Workspace } from "@repo/contracts";
import {
  Activity,
  Bell,
  BookOpen,
  Bot,
  CalendarDays,
  ChartNoAxesCombined,
  ChartColumn,
  ClipboardCheck,
  Files,
  FolderKanban,
  Gauge,
  Globe,
  House,
  Lightbulb,
  MessagesSquare,
  Plug,
  Settings2,
  Swords,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { portfolio } from "./dashboard/paths";
import { insightsPath, pages, reportsPath, type Page } from "./insights/links";

export type Destination = {
  name: string;
  href: string;
  icon: LucideIcon;
  keywords?: string;
};

export type Navigation = {
  workspace: Workspace;
  project: Project | null;
  view: string;
  filters: string;
  reviewed: boolean;
  user: { name: string; email: string; operator?: true };
};

export function destinations({
  workspace,
  project,
  view,
  filters,
  reviewed,
  user,
}: Navigation) {
  const root = portfolio(workspace.id);
  const context = project ? "&context=" + project.id : "";
  const all = {
    name: "Projects",
    href: root,
    icon: FolderKanban,
    keywords: "workspaces switch brand",
  };
  const team = {
    key: "members",
    name: "Team",
    href: root + "&view=members" + context,
    icon: Users,
    keywords: "members invitations access",
  };
  const activity = {
    key: "activity",
    name: "Activity",
    href: root + "&view=activity" + context,
    icon: Activity,
    keywords: "audit history logs",
  };
  const workspaceLinks = [
    ...(can(workspace.role, "members.manage") ? [team] : []),
    ...(can(workspace.role, "activity.read") ? [activity] : []),
  ];
  const operations = user.operator
    ? {
        name: "Operations",
        href: root + "&view=operations" + context,
        icon: Gauge,
        keywords: "admin health",
      }
    : null;
  const workspacePage =
    view === "members" ? team : view === "activity" ? activity : all;
  if (!project) {
    const primary = [all, ...workspaceLinks];
    return {
      primary,
      active: workspacePage.name,
      settings: null,
      operations,
      tabs: [],
      search: primary,
    };
  }

  const scope = root + "&project=" + project.id;
  const dashboard = (page: Page, icon: LucideIcon) => ({
    key: page,
    name: pages[page],
    icon,
    href: "/" + page + scope.slice(scope.indexOf("?")) + filters,
  });
  const home = dashboard("home", House);
  const visibility = dashboard("visibility", ChartNoAxesCombined);
  const prompts = dashboard("prompts", MessagesSquare);
  const sources = dashboard("sources", Globe);
  const insights = {
    key: "insights",
    name: "Insights",
    icon: Lightbulb,
    href: insightsPath(workspace.id, project.id),
    keywords: "actions recommendations evidence opportunities",
  };
  const content = {
    key: "content",
    name: "Content queue",
    icon: CalendarDays,
    href: scope + "&view=content",
    keywords: "calendar automation topics articles pause reserve schedule",
  };
  const primary = [
    home,
    insights,
    visibility,
    prompts,
    dashboard("competitors", Swords),
    sources,
  ];
  const searchReport = can(workspace.role, "reports.read")
    ? [
        {
          key: "search",
          name: "Google Search",
          href: scope + "&view=search",
          icon: ChartColumn,
          keywords: "search console gsc keywords rankings impressions indexing",
        },
      ]
    : [];
  const google = can(workspace.role, "connections.manage")
    ? [
        {
          key: "google",
          name: "Google",
          href: scope + "&view=google",
          icon: Plug,
          keywords: "search console gsc analytics ga4 integrations connections",
        },
      ]
    : [];
  const agents = can(workspace.role, "agents.manage")
    ? [
        {
          key: "agents",
          name: "Agents",
          href: "/settings/agents" + scope.slice(scope.indexOf("?")),
          icon: Bot,
          keywords:
            "MCP CLI REST API OAuth access Codex Claude Code integrations",
        },
      ]
    : [];
  const settings = {
    name: "Settings",
    href: scope,
    icon: Settings2,
    keywords: "brand website setup domains DNS project settings",
  };
  const providers = {
    key: "providers",
    name: "AI providers",
    href: scope + "&view=providers",
    icon: Wallet,
    keywords: "providers keys usage connections models",
  };
  const library = {
    key: "library",
    name: "Question library",
    href: scope + "&view=library" + filters,
    icon: BookOpen,
    keywords: "manage questions buyers topics",
  };
  const checks = {
    key: "checks",
    name: "Checks",
    href: scope + "&view=checks" + filters,
    icon: ClipboardCheck,
    keywords: "runs history",
  };
  const reports = {
    key: "reports",
    name: "Reports",
    href: scope + "&view=reports" + filters,
    icon: Files,
    keywords: "metrics snapshots",
  };
  const notifications = {
    key: "notifications",
    name: "Notifications",
    href: reportsPath(workspace.id, project.id) + "&tab=preferences",
    icon: Bell,
    keywords: "reports alerts email Slack delivery quiet hours",
  };
  const search: Destination[] = [
    ...primary,
    ...(can(workspace.role, "reports.read") ? [content] : []),
    ...(reviewed ? [library] : []),
    checks,
    reports,
    notifications,
    settings,
    providers,
    ...google,
    ...searchReport,
    ...agents,
    {
      name: "Traffic",
      href: sources.href + "&view=traffic",
      icon: ChartColumn,
      keywords:
        "google search console gsc analytics ga4 sessions referrals clicks",
    },
    ...workspaceLinks,
    all,
  ];
  if (can(workspace.role, "spend"))
    search.push({
      name: "Plan a check",
      href: providers.href + "&section=plan",
      icon: ClipboardCheck,
      keywords: "run quote",
    });
  if (can(workspace.role, "schedules.manage"))
    search.push({
      name: "Schedules",
      href: providers.href + "&section=schedules",
      icon: Activity,
      keywords: "recurring automatic",
    });
  const groups = [
    {
      parent: settings,
      tabs: [
        { key: "projects", ...settings, name: "Brand" },
        providers,
        ...google,
        ...agents,
        notifications,
        ...workspaceLinks,
      ],
    },
    {
      parent: visibility,
      tabs: [
        { ...visibility, name: "Overview" },
        ...searchReport,
        checks,
        reports,
      ],
    },
    {
      parent: insights,
      tabs: can(workspace.role, "reports.read")
        ? [{ ...insights, name: "Overview" }, content]
        : [],
    },
    { parent: prompts, tabs: [{ ...prompts, name: "Overview" }, library] },
  ];
  const group = groups.find((g) => g.tabs.some((tab) => tab.key === view));
  const active =
    view === "updates"
      ? "Reports & alerts"
      : (group?.parent.name ?? primary.find((item) => item.key === view)?.name);
  const tabs =
    group && (group.parent !== prompts || reviewed)
      ? group.tabs.map((tab) => ({ ...tab, current: tab.key === view }))
      : [];
  return { primary, active, settings, operations, tabs, search };
}
