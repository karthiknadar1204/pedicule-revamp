import {
  editorialCommand,
  type ArticleDetail,
  type ArticleDraft,
  type EditorialCommand,
} from "@repo/contracts";
import { Check, Copy, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Modal } from "../modal";
import { Draft, Reference } from "./article-reader";

export type Edit = Extract<EditorialCommand, { action: "edit" }>;

function blocksOf(source: string) {
  const blocks: string[] = [];
  let lines: string[] = [];
  let fence = "";
  const rows = source.split("\n");
  for (const [index, line] of rows.entries()) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (marker && !fence) fence = marker;
    else if (fence && marker?.startsWith(fence) && line.trim() === marker)
      fence = "";
    if (!line && !fence && lines.length && index < rows.length - 1) {
      blocks.push(lines.join("\n"));
      lines = [];
    } else lines.push(line);
  }
  if (lines.length) blocks.push(lines.join("\n"));
  return blocks;
}

function tableRows(block: string) {
  const lines = block.split("\n");
  if (!/^\s*\|?\s*:?-+:?\s*\|/.test(lines[1] ?? "")) return null;
  if (
    !lines[0]?.includes("|") ||
    !lines.every((s) => s.trim().startsWith("|") && s.trim().endsWith("|"))
  )
    return null;
  const rows = lines.map((s) => s.split(/(?<!\\)\|/g));
  if (!rows.every((r) => r.length === rows[0]?.length && r.length >= 3))
    return null;
  return rows;
}

function TableEditor({
  rows,
  change,
}: {
  rows: string[][];
  change: (value: string) => void;
}) {
  return (
    <div className="min-w-0 overflow-x-auto rounded-lg border">
      <table className="w-full text-left">
        <tbody className="divide-y">
          {rows.map(
            (row, i) =>
              i !== 1 && (
                <tr key={i} className="divide-x">
                  {row.slice(1, -1).map((value, j) => (
                    <td className="min-w-32" key={j}>
                      <Textarea
                        aria-label={
                          "Table row " +
                          (i === 0 ? 1 : i) +
                          ", column " +
                          (j + 1)
                        }
                        rows={1}
                        className={
                          "min-h-10 min-w-32 resize-none rounded-none border-0 focus-visible:ring-inset " +
                          (i === 0 ? "font-medium" : "")
                        }
                        value={value}
                        onChange={(e) => {
                          const cell = e.target.value
                            .replace(/\n/g, " ")
                            .replace(/(?<!\\)\|/g, "\\|");
                          const next = rows.map((r, k) =>
                            k === i
                              ? r.map((s, c) => (c === j + 1 ? cell : s))
                              : r,
                          );
                          change(next.map((r) => r.join("|")).join("\n"));
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ),
          )}
        </tbody>
      </table>
    </div>
  );
}

function BlockEditor({
  blocks,
  change,
}: {
  blocks: string[];
  change: (value: string[]) => void;
}) {
  return (
    <div className="grid min-w-0 gap-3">
      {blocks.map((block, i) => {
        const table = tableRows(block);
        const heading = /^##[ \t]/.test(block);
        const update = (text: string) =>
          change(blocks.map((s, k) => (k === i ? text : s)));
        const sectionEnd = heading
          ? blocks.findIndex((line, j) => j > i && /^##[ \t]/.test(line))
          : i + 1;
        return (
          <div
            key={i}
            className="group grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-1"
          >
            {table ? (
              <TableEditor rows={table} change={update} />
            ) : (
              <Textarea
                aria-label={"Article block " + (i + 1)}
                rows={1}
                className={
                  "min-h-10 resize-none border-transparent leading-relaxed hover:border-input dark:bg-transparent md:text-base " +
                  (heading ? "font-semibold" : "")
                }
                value={block}
                onChange={(e) => update(e.target.value)}
              />
            )}
            <div className="mt-1 grid text-muted-foreground sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
              <Button
                variant="ghost"
                size="icon-xs"
                title="Insert paragraph"
                aria-label={"Insert paragraph after block " + (i + 1)}
                onClick={() =>
                  change([
                    ...blocks.slice(0, i + 1),
                    "",
                    ...blocks.slice(i + 1),
                  ])
                }
              >
                <Plus />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                title={heading ? "Remove section" : "Remove block"}
                aria-label={
                  heading
                    ? "Remove section " + block.slice(3)
                    : "Remove block " + (i + 1)
                }
                onClick={() =>
                  change([
                    ...blocks.slice(0, i),
                    ...blocks.slice(
                      sectionEnd < 0 ? blocks.length : sectionEnd,
                    ),
                  ])
                }
              >
                <Trash2 />
              </Button>
            </div>
          </div>
        );
      })}
      <Button
        className="justify-self-start"
        variant="outline"
        size="sm"
        onClick={() => change([...blocks, ""])}
      >
        <Plus /> Add paragraph
      </Button>
    </div>
  );
}

function Questions({
  items,
  change,
}: {
  items: ArticleDraft["faq"];
  change: (items: ArticleDraft["faq"]) => void;
}) {
  return (
    <section className="grid gap-3 border-t pt-5">
      <h3 className="font-medium">Frequently asked questions</h3>
      {items.map((item, i) => (
        <div key={i} className="grid gap-2">
          <div className="flex gap-2">
            <Input
              aria-label={"Question " + (i + 1)}
              maxLength={500}
              placeholder="Question"
              value={item.question}
              onChange={(e) =>
                change(
                  items.map((s, k) =>
                    k === i ? { ...item, question: e.target.value } : s,
                  ),
                )
              }
            />
            <Button
              aria-label={"Remove question " + (i + 1)}
              variant="ghost"
              size="icon-sm"
              onClick={() => change(items.filter((_, k) => k !== i))}
            >
              <Trash2 />
            </Button>
          </div>
          <Textarea
            aria-label={"Answer " + (i + 1)}
            maxLength={8000}
            placeholder="Answer"
            value={item.answer}
            onChange={(e) =>
              change(
                items.map((s, k) =>
                  k === i ? { ...item, answer: e.target.value } : s,
                ),
              )
            }
          />
        </div>
      ))}
      <Button
        className="justify-self-start"
        size="sm"
        variant="outline"
        disabled={items.length >= 30}
        onClick={() => change([...items, { question: "", answer: "" }])}
      >
        <Plus /> Add question
      </Button>
    </section>
  );
}

function Sources({ data }: { data: ArticleDetail }) {
  const [copied, set] = useState("");
  const sheet = data.evidence;
  if (!sheet) return null;
  const urls = new Map(
    [...sheet.site.pages, ...sheet.sources].map((s) => [s.url, s.title]),
  );
  if (!urls.size) return null;
  return (
    <details className="min-w-0 rounded-lg border px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Source links · {urls.size}
      </summary>
      <p className="mt-3 text-muted-foreground">
        Copy a Markdown link and paste it beside the supported claim.
      </p>
      {[...urls].map(([url, title]) => (
        <div
          key={url}
          className="mt-3 flex items-start justify-between gap-2 border-t pt-3"
        >
          <div className="grid min-w-0 gap-1">
            <Reference url={url}>{title || url}</Reference>
            <span className="break-all text-xs text-muted-foreground">
              {url}
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              const name = (title || url).replace(/[[\]]/g, "");
              const target = url.replace(/\(/g, "%28").replace(/\)/g, "%29");
              try {
                await navigator.clipboard.writeText(
                  "[" + name + "](" + target + ")",
                );
                set(url);
              } catch {
                set("unavailable");
              }
            }}
          >
            {copied === url ? (
              <>
                <Check /> Copied
              </>
            ) : (
              <>
                <Copy /> Copy
              </>
            )}
          </Button>
        </div>
      ))}
      {copied === "unavailable" && (
        <p role="status">Select the URL above to copy it.</p>
      )}
    </details>
  );
}

function content(draft: ArticleDraft) {
  const text = draft.markdown.replace(/^# [^\n]*\n+/, "");
  const start =
    draft.faq.length && draft.faqHeading
      ? text.lastIndexOf("\n## " + draft.faqHeading + "\n")
      : -1;
  return (start >= 0 ? text.slice(0, start) : text).trimEnd();
}

export function ArticleEditor({
  data,
  pending,
  error,
  submit,
  close,
}: {
  data: ArticleDetail;
  pending: boolean;
  error: string;
  submit: (edit: Edit) => void;
  close: () => void;
}) {
  const original = data.draft!;
  const plan = data.plan!;
  const [title, setTitle] = useState(plan.title);
  const [description, describe] = useState(plan.description);
  const [faq, setFaq] = useState(original.faq);
  const [blocks, edit] = useState(() => blocksOf(content(original)));
  const [cancel, ask] = useState(false);
  const [removed, remember] = useState<string[] | null>(null);
  const body = blocks.join("\n\n");
  const markdown = [
    "# " + title.trim(),
    body.trimEnd(),
    ...(faq.length && original.faqHeading
      ? [
          "## " + original.faqHeading,
          ...faq.map(
            (f) => "**" + f.question.trim() + "**\n\n" + f.answer.trim(),
          ),
        ]
      : []),
  ].join("\n\n");
  const dirty =
    title !== plan.title ||
    description !== plan.description ||
    body !== content(original) ||
    JSON.stringify(faq) !== JSON.stringify(original.faq);
  const command: Edit = {
    action: "edit",
    id: data.id,
    updatedAt: data.updatedAt,
    title: title.trim(),
    description: description.trim(),
    markdown,
    faq,
  };
  const valid = editorialCommand.safeParse(command).success;
  useEffect(() => {
    if (!dirty) return;
    const leave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);
  return (
    <Tabs
      data-article-review
      defaultValue="blocks"
      className="mx-auto w-full max-w-3xl min-w-0 gap-5"
    >
      <div className="sticky top-0 z-10 grid gap-2 border-b bg-background py-3 min-[801px]:top-[52px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList aria-label="Edit views">
            <TabsTrigger value="blocks">Blocks</TabsTrigger>
            <TabsTrigger value="markdown">Markdown</TabsTrigger>
            <TabsTrigger value="preview">Preview</TabsTrigger>
          </TabsList>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => (dirty ? ask(true) : close())}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!valid || !dirty || pending}
              onClick={() => submit(command)}
            >
              {pending ? "Saving…" : "Save revision"}
            </Button>
          </div>
        </div>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        {!valid && (
          <p className="text-sm text-muted-foreground" role="status">
            Enter a title, a single-line description, at least 100 characters of
            Markdown and complete answers for every question.
          </p>
        )}
      </div>
      <fieldset disabled={pending} className="grid min-w-0 gap-5 text-sm">
        <h1 className="text-xl font-semibold">Edit draft</h1>
        <p className="text-muted-foreground">
          Saving creates a new revision and clears prior approval. Verify the
          new revision before approving it.
        </p>
        <div className="grid gap-2">
          <Label htmlFor="article-title">Article title</Label>
          <Input
            id="article-title"
            className="h-11 font-medium md:text-lg"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="article-meta">Search description</Label>
          <Textarea
            id="article-meta"
            maxLength={320}
            value={description}
            onChange={(e) => describe(e.target.value.replace(/\n/g, " "))}
          />
        </div>
        <Sources data={data} />
        <TabsContent value="blocks" className="min-w-0">
          {removed && (
            <Button
              size="sm"
              className="mb-3"
              variant="outline"
              onClick={() => {
                edit(removed);
                remember(null);
              }}
            >
              Undo removal
            </Button>
          )}
          <BlockEditor
            blocks={blocks}
            change={(next) => {
              remember(next.length < blocks.length ? blocks : null);
              edit(next);
            }}
          />
        </TabsContent>
        <TabsContent value="markdown">
          <p className="mb-2 text-muted-foreground">
            The title and FAQ are managed separately. Use Markdown links and
            headings without raw HTML or JSX.
          </p>
          <Textarea
            className="min-h-64 font-mono leading-relaxed"
            aria-label="Article Markdown"
            value={body}
            maxLength={200000}
            onChange={(e) => {
              remember(null);
              edit(blocksOf(e.target.value));
            }}
          />
        </TabsContent>
        <TabsContent value="preview">
          <h2 className="mb-4 text-2xl font-semibold">{title}</h2>
          <Draft
            draft={{ ...original, markdown, faq, warnings: [], citations: [] }}
            sheet={data.evidence}
          />
        </TabsContent>
        {original.faqHeading && <Questions items={faq} change={setFaq} />}
      </fieldset>
      {cancel && (
        <Modal
          confirmation
          pending={pending}
          close={() => ask(false)}
          title="Discard unsaved changes?"
        >
          <DialogDescription>
            The saved revision will stay unchanged.
          </DialogDescription>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => ask(false)}>
              Keep editing
            </Button>
            <Button variant="destructive" onClick={close}>
              Discard changes
            </Button>
          </div>
        </Modal>
      )}
    </Tabs>
  );
}
