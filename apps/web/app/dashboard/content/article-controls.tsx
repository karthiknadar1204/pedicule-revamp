import type {
  ArticleCommand,
  ArticleDashboard,
  ArticleSummary,
  ContentItem,
  WriterSettings,
} from "@repo/contracts";
import { BookOpen, FilePenLine } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { Modal } from "../modal";
import { Choice } from "../search/keywords/market";
import { Confirm } from "./controls";

export type ArticleActions = {
  pending: boolean;
  error: string;
  submit: (command: ArticleCommand) => void;
};
export const modes = [
  { value: "immediate", label: "Immediate" },
  { value: "batch", label: "Batch" },
  { value: "agent", label: "CLI or MCP" },
] as const;
const hints = {
  immediate: "Use the connected models as each step becomes ready.",
  batch:
    "Send supported requests to your provider’s batch queue. Results may take longer and can cost less.",
  agent:
    "Selected roles wait for answers from your CLI or MCP agent. Other roles use your connected models.",
};
const roles = ["researcher", "planner", "writer", "illustrator"] as const;
const options = [
  ["requireSources", "Require external sources"],
  ["internalLinks", "Link to relevant pages on your site"],
  ["latinSlugs", "Use Latin characters in page slugs"],
] as const;

export function WritingSettings({
  initial,
  close,
  submit,
  pending,
  error,
}: ArticleActions & { initial: WriterSettings; close: () => void }) {
  const [settings, set] = useState(initial);
  const { mode, delegate } = settings;
  return (
    <Modal title="Writing settings" close={close} pending={pending}>
      <p className="text-sm text-muted-foreground">
        Changes apply to future drafts. Articles in progress keep their original
        settings.
      </p>
      <fieldset className="grid gap-4" disabled={pending}>
        <div className="flex items-center justify-between gap-2">
          <h3>Generation mode</h3>
          <Choice
            title="Generation mode"
            options={[...modes]}
            value={mode}
            choose={(mode) => set({ ...settings, mode })}
          />
        </div>
        <p className="text-sm text-muted-foreground">{hints[mode]}</p>
        {mode === "agent" && (
          <div className="grid grid-cols-2 gap-3">
            {roles.map((role) => (
              <Label key={role} className="capitalize">
                <Checkbox
                  checked={delegate.includes(role)}
                  onCheckedChange={(v) =>
                    set({
                      ...settings,
                      delegate: v
                        ? [...delegate, role]
                        : delegate.filter((r) => r !== role),
                    })
                  }
                />
                {role}
              </Label>
            ))}
          </div>
        )}
        <div className="grid gap-4 border-t pt-5">
          {options.map(([key, label]) => (
            <Label key={key}>
              <Checkbox
                checked={settings[key]}
                onCheckedChange={(v) => set({ ...settings, [key]: v })}
              />
              {label}
            </Label>
          ))}
        </div>
      </fieldset>
      <p className="text-sm text-muted-foreground">
        Automatic and manual drafts can use your DataForSEO and AI credits.
      </p>
      {error && <p role="alert">{error}</p>}
      <Button
        disabled={pending || (mode === "agent" && !delegate.length)}
        onClick={() => submit({ action: "settings", settings })}
      >
        Save writing settings
      </Button>
    </Modal>
  );
}

type Page = ArticleDashboard["pages"][number];

function Target({
  pages,
  choice,
  select,
}: {
  pages: Page[];
  choice: Page | null;
  select: (page: Page | null) => void;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>Page to improve</Label>
      <Combobox<Page>
        items={pages}
        itemToStringLabel={(p) => p.title + " " + p.url}
        value={choice}
        onValueChange={select}
        autoHighlight
      >
        <ComboboxTrigger
          id={id}
          render={<Button variant="outline" type="button" />}
          className="w-full min-w-0 gap-2"
        >
          <span className="flex-1 truncate text-left">
            {choice?.title || choice?.url || "Select a scanned page"}
          </span>
        </ComboboxTrigger>
        <ComboboxContent className="min-w-0 shadow-xl">
          <ComboboxInput
            aria-label="Search scanned pages"
            placeholder="Search by title or URL"
            showTrigger={false}
          />
          <ComboboxEmpty>No matching pages</ComboboxEmpty>
          <ComboboxList>
            {(p: Page) => (
              <ComboboxItem
                key={p.url}
                value={p}
                className="cursor-pointer py-2"
              >
                <span className="grid min-w-0 gap-1 wrap-anywhere">
                  <span>{p.title}</span>
                  <span className="text-xs text-muted-foreground">{p.url}</span>
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {choice && <p className="text-xs text-muted-foreground">{choice.url}</p>}
    </div>
  );
}

export function active(a: ArticleSummary) {
  return !["parked", "cancelled", "completed"].includes(a.status);
}
export function ArticleStart({
  item,
  dashboard,
  show,
  pending,
  error,
  submit,
}: ArticleActions & {
  item: ContentItem;
  dashboard: ArticleDashboard;
  show: (id: string) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [confirm, ask] = useState(false);
  const { articles, pages, editable, settings } = dashboard;
  const last = articles.find((a) => a.ideaId === item.id);
  const current = articles.find(active);
  const choice = pages.find((p) => p.url === url) ?? null;
  const edit = item.status === "approved" || !!choice;
  const allowed =
    editable &&
    !current &&
    ["approved", "scheduled", "review"].includes(item.status) &&
    (!edit || pages.length > 0);
  if (!last && !allowed) return null;
  const title = edit
    ? "Draft page update"
    : last
      ? "Create another draft"
      : "Create draft";
  return (
    <section className="grid min-w-0 gap-3 border-y py-4">
      {last && (
        <Button variant="outline" onClick={() => show(last.id)}>
          <BookOpen />
          {active(last) ? "Open current article" : "Open latest article"}
        </Button>
      )}
      {allowed && (
        <>
          {pages.length > 0 && (
            <Target
              pages={pages}
              choice={choice}
              select={(p) => setUrl(p?.url ?? null)}
            />
          )}
          {item.status !== "approved" &&
            (choice ? (
              <Button
                variant="link"
                className="w-fit px-0"
                onClick={() => setUrl(null)}
              >
                Write a new page instead
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">
                Leave the page empty for a new article.
              </p>
            ))}
          <Button
            disabled={pending || (edit && !choice)}
            onClick={() => ask(true)}
          >
            <FilePenLine />
            {title}
          </Button>
          {confirm && (
            <Confirm
              pending={pending}
              error={error}
              close={() => ask(false)}
              title={title}
              submit={submit}
              command={{
                action: "start",
                ideaId: item.id,
                target: choice?.url ?? null,
              }}
              detail={[
                "Research and drafting can use your DataForSEO and AI credits.",
                hints[settings.mode],
                choice
                  ? "The live page stays unchanged."
                  : "The draft stays in review.",
              ].join(" ")}
            />
          )}
        </>
      )}
    </section>
  );
}
