import type { ArticleRevision } from "@repo/contracts";
import { useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function RevisionSelect({
  revisions,
  value,
  label,
  select,
}: {
  revisions: ArticleRevision[];
  value: ArticleRevision;
  label: string;
  select: (id: string | null) => void;
}) {
  const options = revisions.map((row) => ({
    value: row.id,
    label: "Revision " + row.revision,
  }));
  return (
    <Select
      key={value.id}
      items={options}
      value={value.id}
      onValueChange={select}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false}>
        {options.map(({ value, label }) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function fields(
  { article, sources, links }: ArticleRevision,
  compareQuotes: boolean,
) {
  const result = new Map([
    ["Title", article.title],
    ["Description", article.description],
    ["Slug", article.slug],
    ["Introduction", article.introduction],
  ]);
  article.sections.forEach(({ heading, paragraphs, factIds, linkIds }, i) => {
    const label = "Section " + (i + 1) + " · ";
    result.set(label + "Heading", heading);
    paragraphs.forEach((text, j) =>
      result.set(label + "Paragraph " + (j + 1), text),
    );
    result.set(
      label + "Sources",
      factIds
        .map((id) => {
          const source = sources[id - 1];
          return compareQuotes && source?.quote
            ? source.quote + " · " + source.url
            : "#" + id + " · " + source?.url;
        })
        .join("\n"),
    );
    result.set(
      label + "Internal links",
      linkIds.map((id) => links[id - 1]?.url).join("\n"),
    );
  });
  return result;
}

export function ArticleComparison({
  current,
  previous,
}: {
  current: ArticleRevision;
  previous: ArticleRevision[];
}) {
  const [id, select] = useState<string | null>(null);
  const base = previous.find((row) => row.id === id) ?? previous[0];
  if (!base) return null;
  const compareQuotes = base.researchAt !== current.researchAt;
  const before = fields(base, compareQuotes);
  const after = fields(current, compareQuotes);
  const changes = [...new Set([...before.keys(), ...after.keys()])].filter(
    (name) => before.get(name) !== after.get(name),
  );
  return (
    <div className="grid grid-cols-1 gap-4 border-t pt-4">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
        Changes since
        <RevisionSelect
          label="Compare against"
          revisions={previous}
          value={base}
          select={select}
        />
      </div>
      {!changes.length && <p>Both revisions have the same content.</p>}
      {changes.map((name) => (
        <div key={name} className="grid grid-cols-1 gap-1 whitespace-pre-wrap">
          <strong className="text-[13px]">{name}</strong>
          {before.get(name) && (
            <del className="rounded-md bg-destructive/10 px-3 py-2 decoration-destructive/60">
              <span className="sr-only">Removed </span>
              {before.get(name)}
            </del>
          )}
          {after.get(name) && (
            <ins className="rounded-md bg-chart-3/10 px-3 py-2 no-underline">
              <span className="sr-only">Added </span>
              {after.get(name)}
            </ins>
          )}
        </div>
      ))}
    </div>
  );
}
