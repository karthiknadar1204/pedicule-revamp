import {
  articleBody,
  type ArticleBody,
  type ArticleRevision,
  type ResearchSheet,
} from "@repo/contracts";
import { Bold, Italic, Plus, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Section = ArticleBody["sections"][number];

export function Inline({ text }: { text: string }) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((piece, i) => {
    if (i % 2 === 0) return piece;
    return piece.startsWith("**") ? (
      <strong key={i}>{piece.slice(2, -2)}</strong>
    ) : (
      <em key={i}>{piece.slice(1, -1)}</em>
    );
  });
}

function Paragraph({
  label,
  text,
  change,
  remove,
}: {
  label: string;
  text: string;
  change: (text: string) => void;
  remove?: () => void;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  function format(mark: string) {
    const input = field.current;
    if (!input) return;
    const { selectionStart: start, selectionEnd: end } = input;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const selection = text.slice(start, end);
    const clear = before.endsWith(mark) && after.startsWith(mark);
    change(
      clear
        ? before.slice(0, -mark.length) + selection + after.slice(mark.length)
        : before + mark + selection + mark + after,
    );
    const offset = clear ? -mark.length : mark.length;
    input.focus();
    requestAnimationFrame(() =>
      input.setSelectionRange(start + offset, end + offset),
    );
  }
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <div
          className="flex items-center"
          role="group"
          aria-label={label + " formatting"}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Bold"
            title="Bold"
            onClick={() => format("**")}
          >
            <Bold />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Italic"
            title="Italic"
            onClick={() => format("*")}
          >
            <Italic />
          </Button>
          {remove && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Remove paragraph"
              title="Remove paragraph"
              onClick={remove}
            >
              <X />
            </Button>
          )}
        </div>
      </div>
      <Textarea
        id={id}
        ref={field}
        required
        value={text}
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (!event.metaKey && !event.ctrlKey) return;
          const key = event.key.toLowerCase();
          if (key !== "b" && key !== "i") return;
          event.preventDefault();
          format(key === "b" ? "**" : "*");
        }}
      />
      {text.includes("*") && (
        <p className="border-l-2 pl-3 text-[13px] text-muted-foreground">
          <Inline text={text} />
        </p>
      )}
    </div>
  );
}

function References({
  label,
  options,
  ids,
  limit,
  change,
}: {
  label: string;
  options: { url: string; title: string }[];
  ids: number[];
  limit: number;
  change: (ids: number[]) => void;
}) {
  if (!options.length) return null;
  return (
    <details className="rounded-lg border">
      <summary className="cursor-pointer px-3 py-2 text-[13px] font-medium">
        {label}{" "}
        <span className="ml-1 text-muted-foreground">
          {ids.length}/{limit}
        </span>
      </summary>
      <div className="max-h-64 divide-y overflow-y-auto border-t">
        {options.map(({ title, url }, i) => {
          const id = i + 1;
          const selected = ids.includes(id);
          return (
            <Label
              className="items-start p-3 text-[13px] leading-5 font-normal"
              key={id}
            >
              <Checkbox
                className="mt-0.5"
                checked={selected}
                disabled={!selected && ids.length >= limit}
                onCheckedChange={(checked) =>
                  change(checked ? [...ids, id] : ids.filter((n) => n !== id))
                }
              />
              <span>
                {title}
                <span className="block text-xs text-muted-foreground">
                  {url}
                </span>
              </span>
            </Label>
          );
        })}
      </div>
    </details>
  );
}

function validate(body: ArticleBody) {
  const result = articleBody.safeParse(body);
  if (result.success) return null;
  const path = result.error.issues[0]?.path ?? [];
  if (path.length === 0)
    return "Write at least 120 words across the introduction and paragraphs.";
  const prefix =
    path[0] === "sections" ? "Section " + (Number(path[1]) + 1) + " · " : "";
  const field = String(path[2] ?? path[0]);
  if (field === "factIds") return prefix + "Select at least one source.";
  if (field === "slug")
    return "Use up to 100 lowercase letters, digits and single hyphens for the slug.";
  const hints: Record<string, string> = {
    title: "Title must be 8–120 characters.",
    description: "Description must be 30–200 characters.",
    introduction: "Introduction must be 40–1,200 characters.",
    heading: "Heading must be 4–140 characters.",
    paragraphs:
      "Paragraph " + (Number(path[3]) + 1) + " must be 20–1,500 characters.",
  };
  return prefix + hints[field] + " Remove links, code and line breaks.";
}

export function ArticleEditor({
  value,
  research,
  pending,
  stale,
  error,
  save,
  cancel,
}: {
  value: ArticleRevision;
  research: ResearchSheet;
  pending: boolean;
  stale: boolean;
  error: string;
  save: (body: ArticleBody) => void;
  cancel: () => void;
}) {
  const outdated = value.researchAt !== research.createdAt;
  const [body, set] = useState<ArticleBody>(() =>
    outdated
      ? {
          ...value.article,
          sections: value.article.sections.map((section) => ({
            ...section,
            factIds: section.factIds.flatMap((id) => {
              const source = value.sources[id - 1];
              const index = research.facts.findIndex(
                (fact) =>
                  fact.quote === source?.quote &&
                  research.sources.some(
                    (page) =>
                      page.url === fact.url &&
                      (page.finalUrl ?? page.url) === source.url,
                  ),
              );
              return index < 0 ? [] : [index + 1];
            }),
          })),
        }
      : value.article,
  );
  const facts = research.facts.map(({ quote, url }) => ({ title: quote, url }));
  const issue = stale
    ? "The draft or its research has changed. Copy your edits before reopening the latest revision."
    : validate(body);
  const unchanged =
    !outdated && JSON.stringify(value.article) === JSON.stringify(body);
  function section(index: number, update: Partial<Section>) {
    set({
      ...body,
      sections: body.sections.map((part, i) =>
        i === index ? { ...part, ...update } : part,
      ),
    });
  }
  return (
    <form
      className="grid grid-cols-1 gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!issue && !pending && !unchanged) save(body);
      }}
    >
      <div className="sticky top-0 z-10 grid gap-2 border-b bg-background py-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <strong>Editing revision {value.revision}</strong>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={cancel}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={pending || !!issue || unchanged}
            >
              Save revision
            </Button>
          </div>
        </div>
        {error || issue ? (
          <p role="alert" className="text-[13px] text-chart-4">
            {error || issue}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Saving creates a new revision and restarts editorial checks.
          </p>
        )}
      </div>
      <fieldset disabled={pending} className="grid min-w-0 grid-cols-1 gap-4">
        {outdated && (
          <p className="text-chart-4">
            Research has changed. Check the sources in each section. Only exact
            matches were kept.
          </p>
        )}
        <Label className="grid gap-2">
          Title
          <Input
            required
            value={body.title}
            onChange={(e) => set({ ...body, title: e.target.value })}
          />
        </Label>
        <Label className="grid gap-2">
          Description
          <Textarea
            required
            value={body.description}
            onChange={(e) => set({ ...body, description: e.target.value })}
          />
        </Label>
        <Label className="grid gap-2">
          Slug
          <Input
            required
            value={body.slug}
            onChange={(e) => set({ ...body, slug: e.target.value })}
          />
        </Label>
        <Paragraph
          label="Introduction"
          text={body.introduction}
          change={(introduction) => set({ ...body, introduction })}
        />
        {body.sections.map(({ heading, paragraphs, factIds, linkIds }, i) => {
          const label = "Section " + (i + 1);
          return (
            <section className="grid grid-cols-1 gap-3 border-t pt-5" key={i}>
              <Label className="grid gap-2">
                {label} heading
                <Input
                  required
                  value={heading}
                  onChange={(e) => section(i, { heading: e.target.value })}
                />
              </Label>
              {paragraphs.map((text, j) => (
                <Paragraph
                  key={j}
                  label={label + " paragraph " + (j + 1)}
                  text={text}
                  change={(next) =>
                    section(i, {
                      paragraphs: paragraphs.map((p, k) =>
                        j === k ? next : p,
                      ),
                    })
                  }
                  remove={
                    paragraphs.length > 1
                      ? () =>
                          section(i, {
                            paragraphs: paragraphs.filter((_, k) => j !== k),
                          })
                      : undefined
                  }
                />
              ))}
              {paragraphs.length < 5 && (
                <Button
                  type="button"
                  className="w-fit"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    section(i, { paragraphs: [...paragraphs, ""] })
                  }
                >
                  <Plus />
                  Add paragraph
                </Button>
              )}
              <References
                label="Sources"
                options={facts}
                ids={factIds}
                limit={8}
                change={(ids) => section(i, { factIds: ids })}
              />
              <References
                label="Internal links"
                options={value.links}
                ids={linkIds}
                limit={3}
                change={(ids) => section(i, { linkIds: ids })}
              />
            </section>
          );
        })}
      </fieldset>
    </form>
  );
}
