"use client";

import { can, type Project, type Workspace } from "@repo/contracts";
import {
  Activity,
  Gauge,
  Globe,
  BookOpen,
  ChartNoAxesCombined,
  ChevronRight,
  ChevronsUpDown,
  ClipboardCheck,
  Files,
  FolderKanban,
  House,
  MessagesSquare,
  LoaderCircle,
  PanelLeft,
  Search,
  Settings2,
  Swords,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Image from "next/image";
import Link, { useLinkStatus } from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { portfolio } from "./dashboard/paths";
import { SignOut } from "./google-sign-in";
import { pages, type Page } from "./insights/links";
import s from "./shell.module.css";

type Item = { name: string; icon: LucideIcon; href: string; active: boolean };
type Props = {
  user: { name: string; email: string; operator?: true };
  workspace: Workspace;
  project: Project | null;
  view: string;
  picker: ReactNode;
  dashboard?: { page: Page; base: string; reviewed: boolean };
  children: ReactNode;
};

function destinations({ workspace, project, view, dashboard, user }: Props) {
  const root = portfolio(workspace.id);
  const groups: { label: string; items: Item[] }[] = [];
  if (project) {
    const scope = root + "&project=" + project.id;
    const target = (page: Page, icon: LucideIcon) => ({
      name: pages[page],
      icon,
      active: page === dashboard?.page,
      href: dashboard
        ? dashboard.base.replace("/" + dashboard.page + "?", "/" + page + "?")
        : "/" + page + scope.slice(scope.indexOf("?")),
    });
    const manage = (key: string, name: string, icon: LucideIcon) => ({
      name,
      icon,
      href: scope + "&view=" + key,
      active: !dashboard && key === view,
    });
    groups.push(
      {
        label: "Dashboards",
        items: [
          target("home", House),
          target("visibility", ChartNoAxesCombined),
          target("prompts", MessagesSquare),
          target("competitors", Swords),
          target("sources", Globe),
        ],
      },
      {
        label: "Management",
        items: [
          ...(dashboard?.reviewed === false
            ? []
            : [manage("library", "Question library", BookOpen)]),
          manage("checks", "Checks", ClipboardCheck),
          manage("providers", "Providers and budgets", Wallet),
          manage("reports", "Reports", Files),
          manage("projects", "Project settings", Settings2),
        ],
      },
    );
  }
  const items: Item[] = [
    {
      name: "Projects",
      icon: FolderKanban,
      href: root,
      active: !project && view === "projects",
    },
  ];
  if (can(workspace.role, "members.manage"))
    items.push({
      name: "Members",
      icon: Users,
      active: view === "members",
      href: root + "&view=members",
    });
  if (can(workspace.role, "activity.read"))
    items.push({
      name: "Activity",
      icon: Activity,
      active: view === "activity",
      href: root + "&view=activity",
    });
  groups.push({ label: "Workspace", items });
  if (user.operator)
    groups.push({
      label: "Administration",
      items: [
        {
          name: "Operations",
          icon: Gauge,
          href: root + "&view=operations",
          active: view === "operations",
        },
      ],
    });
  return groups;
}

function LinkProgress() {
  const { pending } = useLinkStatus();
  return pending ? (
    <LoaderCircle
      size={14}
      aria-hidden
      className="ml-auto motion-safe:animate-spin"
    />
  ) : null;
}

export function AppShell(props: Props) {
  const { workspace, project, user, picker, children } = props;
  const [toggled, setToggled] = useState(false);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const groups = destinations(props);
  const links = groups.flatMap((group) => group.items);
  const results = links.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        window.matchMedia("(max-width: 800px)").matches
      )
        setToggled(false);
      if (
        event.key.toLowerCase() !== "k" ||
        !(event.metaKey || event.ctrlKey) ||
        document.querySelector('[role="dialog"]')
      )
        return;
      event.preventDefault();
      setQuery("");
      setSearch(true);
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);
  function close() {
    setSearch(false);
    if (window.matchMedia("(max-width: 800px)").matches) setToggled(false);
  }
  const find = () => {
    setQuery("");
    setSearch(true);
  };
  return (
    <div className={s.shell} data-toggle={toggled}>
      <aside id="navigation" className={s.sidebar}>
        <Link
          href={portfolio(workspace.id)}
          className={s.brand}
          prefetch={false}
        >
          <Image src="/icon.svg" width={22} height={22} alt="" unoptimized />
          Pedicule
        </Link>
        {project ? (
          <Link
            prefetch={false}
            className={s.project}
            href={portfolio(workspace.id)}
            title="Switch project"
          >
            <span>
              <small>{workspace.name}</small>
              <strong>{project.name}</strong>
            </span>
            <ChevronsUpDown size={15} />
          </Link>
        ) : (
          picker
        )}
        <Button className={s.find} variant="outline" onClick={find}>
          <Search /> Search <kbd>⌘ K</kbd>
        </Button>
        <div className={s.navigation}>
          {groups.map(({ label, items }) => (
            <nav aria-label={label} key={label}>
              {label !== "Dashboards" && <div className={s.label}>{label}</div>}
              {items.map(({ name, href, active, icon: Icon }) => (
                <Link
                  prefetch={false}
                  key={name}
                  href={href}
                  onClick={close}
                  aria-current={active ? "page" : undefined}
                >
                  <Icon size={16} />
                  {name}
                  <LinkProgress />
                </Link>
              ))}
            </nav>
          ))}
        </div>
        <div className={s.account}>
          <span aria-hidden="true">{Array.from(user.name)[0]}</span>
          <div>
            <strong>{user.name}</strong>
            <small>{user.email}</small>
          </div>
          <SignOut />
        </div>
      </aside>
      {toggled && (
        <button
          aria-label="Close navigation"
          className={s.backdrop}
          onClick={close}
        />
      )}
      <div className={s.body}>
        <header className={s.header}>
          <Button
            size="icon-sm"
            aria-label="Toggle navigation"
            aria-controls="navigation"
            variant="ghost"
            onClick={() => setToggled(!toggled)}
          >
            <PanelLeft />
          </Button>
          <Separator orientation="vertical" className="h-4! self-center!" />
          <Link
            prefetch={false}
            href={
              project
                ? portfolio(workspace.id) + "&project=" + project.id
                : portfolio(workspace.id)
            }
            aria-label={project ? "Edit project" : "Workspace overview"}
          >
            {project?.name ?? workspace.name}
          </Link>
          <ChevronRight size={13} />
          <span>{links.find((item) => item.active)?.name}</span>
          <Button
            className="ml-auto min-[801px]:hidden"
            variant="ghost"
            size="icon-sm"
            aria-label="Find page"
            onClick={find}
          >
            <Search />
          </Button>
        </header>
        <main className={s.content}>{children}</main>
      </div>
      <Dialog open={search} onOpenChange={setSearch}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>Go to a page</DialogTitle>
          <Input
            aria-label="Search pages"
            placeholder="Search pages…"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            autoFocus
          />
          <div className={s.matches}>
            {results.map(({ name, href, icon: Icon }) => (
              <Link key={name} prefetch={false} href={href} onClick={close}>
                <Icon size={16} />
                {name}
              </Link>
            ))}
            {!results.length && (
              <p className="text-muted-foreground p-2">No matching pages</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
