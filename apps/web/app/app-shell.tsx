"use client";

import type { Project, Workspace } from "@repo/contracts";
import {
  ArrowUpRight,
  Building2,
  Check,
  ChevronRight,
  ChevronsUpDown,
  FolderKanban,
  LoaderCircle,
  PanelLeft,
  Search,
} from "lucide-react";
import Image from "next/image";
import Link, { useLinkStatus } from "next/link";
import { useEffect, useState, type ReactNode, useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import { SheetTitle } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { portfolio } from "./dashboard/paths";
import { SignOut } from "./google-sign-in";
import { destinations, type Destination, type Navigation } from "./navigation";
import s from "./shell.module.css";

type Props = Navigation & {
  choices: Project[];
  workspaces: Workspace[];
  picker: ReactNode;
  children: ReactNode;
};
type Panel = "Search" | "Switch project" | "Account";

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

function NavLink({
  link,
  first,
  active,
  close,
}: {
  link: Destination;
  first?: React.RefObject<HTMLAnchorElement | null>;
  active: boolean;
  close: () => void;
}) {
  const Icon = link.icon;
  return (
    <Link
      prefetch={false}
      href={link.href}
      ref={first}
      onClick={close}
      aria-current={active ? "page" : undefined}
    >
      <Icon size={16} aria-hidden />
      {link.name}
      <LinkProgress />
    </Link>
  );
}

export function AppShell(props: Props) {
  const { workspace, project, user, choices, workspaces, picker, children } =
    props;
  const [toggled, setToggled] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [query, setQuery] = useState("");
  const firstResult = useRef<HTMLAnchorElement>(null);
  const { primary, active, settings, operations, tabs, search } =
    destinations(props);
  const term = query.trim().toLowerCase();
  const results = [...search, ...(operations ? [operations] : [])].filter(
    (link) =>
      [link.name, link.keywords].some((value) =>
        value?.toLowerCase().includes(term),
      ),
  );
  const selected = choices.filter((item) =>
    item.name.toLowerCase().includes(term),
  );
  const root = portfolio(workspace.id);
  const home = project
    ? "/home?workspace=" + workspace.id + "&project=" + project.id
    : root;
  function close() {
    setPanel(null);
    if (window.matchMedia("(max-width: 800px)").matches) setToggled(false);
  }
  function open(next: Panel) {
    setQuery("");
    setPanel(next);
  }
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
      open("Search");
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);

  return (
    <div className={s.shell} data-toggle={toggled}>
      <aside id="navigation" className={s.sidebar}>
        <Link prefetch={false} className={s.brand} href={home} onClick={close}>
          <Image src="/icon.svg" width={21} height={21} alt="" unoptimized />
          Pedicule
        </Link>
        {project ? (
          <button
            type="button"
            className={s.project}
            aria-label={"Switch project, " + project.name}
            aria-haspopup="dialog"
            onClick={() => open("Switch project")}
          >
            <span className={s.monogram} aria-hidden>
              {Array.from(project.name)[0]}
            </span>
            <strong>{project.name}</strong>
            <ChevronsUpDown size={15} aria-hidden />
          </button>
        ) : (
          picker
        )}
        <Button
          className={s.find}
          variant="ghost"
          aria-label="Search pages"
          onClick={() => open("Search")}
        >
          <Search size={16} /> Search <kbd>⌘ K</kbd>
        </Button>
        <nav
          className={s.navigation}
          aria-label={project ? "Primary" : "Workspace"}
        >
          {primary.map((link) => (
            <NavLink
              key={link.name}
              link={link}
              active={link.name === active}
              close={close}
            />
          ))}
        </nav>
        <div className={s.bottom}>
          {settings && (
            <nav aria-label="Preferences">
              <NavLink
                link={settings}
                active={active === "Settings"}
                close={close}
              />
            </nav>
          )}
          <button
            className={s.account}
            type="button"
            aria-label="Account menu"
            aria-haspopup="dialog"
            onClick={() => open("Account")}
          >
            <span aria-hidden>{Array.from(user.name)[0]}</span>
            <div>
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </div>
            <ChevronsUpDown size={14} aria-hidden />
          </button>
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
            href={home}
            aria-label={project ? "Project overview" : "Workspace overview"}
          >
            {project?.name ?? workspace.name}
          </Link>
          <ChevronRight size={13} />
          <span>{active}</span>
          <Button
            className="ml-auto min-[801px]:hidden"
            variant="ghost"
            size="icon-sm"
            aria-label="Find page"
            onClick={() => open("Search")}
          >
            <Search />
          </Button>
          {tabs.length > 0 && (
            <nav className={s.tabs} aria-label={active + " sections"}>
              {tabs.map((tab) => (
                <Link
                  key={tab.key}
                  prefetch={false}
                  href={tab.href}
                  aria-current={tab.current ? "page" : undefined}
                  onClick={close}
                >
                  {tab.name}
                  <LinkProgress />
                </Link>
              ))}
            </nav>
          )}
        </header>
        <main className={s.content}>{children}</main>
      </div>
      <DetailSheet
        open={!!panel}
        onOpenChange={(value) => {
          if (!value) setPanel(null);
        }}
      >
        <DetailContent
          className="data-[side=right]:sm:max-w-md"
          initialFocus={panel === "Account" ? false : undefined}
        >
          <DetailHeader>
            <SheetTitle>{panel}</SheetTitle>
          </DetailHeader>
          <DetailBody className="gap-3">
            {panel === "Account" ? (
              <>
                <div className={s.profile}>
                  <div>
                    <strong>{user.name}</strong>
                    <p>{user.email}</p>
                  </div>
                  <SignOut />
                </div>
                <div className={s.matches}>
                  <Link href={root} prefetch={false} onClick={close}>
                    <Building2 size={16} />
                    {workspace.name}
                    <small>{workspace.role}</small>
                  </Link>
                  {operations && (
                    <NavLink link={operations} active={false} close={close} />
                  )}
                </div>
              </>
            ) : (
              <>
                <Input
                  aria-label={
                    panel === "Search" ? "Search pages" : "Search projects"
                  }
                  placeholder={
                    panel === "Search"
                      ? "Find a page or setting…"
                      : "Find a project…"
                  }
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing)
                      firstResult.current?.click();
                  }}
                  autoFocus
                />
                {panel === "Search" ? (
                  <div className={s.matches}>
                    {results.map((item, index) => (
                      <NavLink
                        key={item.name}
                        first={index === 0 ? firstResult : undefined}
                        link={item}
                        active={false}
                        close={close}
                      />
                    ))}
                    {!results.length && <p>No matching pages</p>}
                  </div>
                ) : (
                  <div className={s.matches}>
                    <p>{workspace.name}</p>
                    {selected.map((item, index) => (
                      <Link
                        key={item.id}
                        ref={index === 0 ? firstResult : undefined}
                        prefetch={false}
                        href={
                          "/home?workspace=" +
                          workspace.id +
                          "&project=" +
                          item.id
                        }
                        onClick={close}
                      >
                        <span className={s.monogram} aria-hidden>
                          {Array.from(item.name)[0]}
                        </span>
                        {item.name}
                        {item.id === project?.id && (
                          <Check
                            size={15}
                            className="ml-auto"
                            aria-label="Current project"
                          />
                        )}
                      </Link>
                    ))}
                    {!selected.length && <p>No matching projects</p>}
                    <Separator className="my-2" />
                    <Link prefetch={false} href={root} onClick={close}>
                      <FolderKanban size={16} />
                      Manage projects
                    </Link>
                    {workspaces
                      .filter((w) => w.id !== workspace.id)
                      .map((w) => (
                        <Link
                          key={w.id}
                          prefetch={false}
                          href={portfolio(w.id)}
                          onClick={close}
                        >
                          <Building2 size={16} />
                          {w.name}
                          <ArrowUpRight size={14} className="ml-auto" />
                        </Link>
                      ))}
                  </div>
                )}
              </>
            )}
          </DetailBody>
        </DetailContent>
      </DetailSheet>
    </div>
  );
}
