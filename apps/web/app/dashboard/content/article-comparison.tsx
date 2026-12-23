import type { ArticleRevision, ContentBrief } from "@repo/contracts";
import { Columns2 } from "lucide-react";
import {
  DetailSheet,
  DetailContent,
  DetailHeader,
} from "@/components/ui/detail-sheet";
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { PagePreview } from "../page-preview";
import { Inline } from "./article-editor";
import { useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function PageComparison({
  value,
  brief,
  url,
}: {
  value: ArticleRevision;
  brief: ContentBrief;
  url: string;
}) {
  const { article, revision, researchAt } = value;
  const scope = new URLSearchParams({
    workspace: brief.workspaceId,
    project: brief.projectId,
  }).toString();
  const passage =
    brief.research?.createdAt === researchAt
      ? brief.research.details?.plan?.passage
      : null;
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="text-[13px]">Current page</h3>
        <DetailSheet>
          <SheetTrigger render={<Button variant="outline" size="sm" />}>
            <Columns2 aria-hidden /> View side by side
          </SheetTrigger>
          <DetailContent className="data-[side=right]:sm:max-w-[min(96vw,80rem)]">
            <DetailHeader>
              <SheetTitle>Current page and proposed copy</SheetTitle>
              <SheetDescription>
                Revision {revision} · {brief.topic.title}
              </SheetDescription>
            </DetailHeader>
            <div className="grid min-h-0 min-w-0 grid-cols-1 gap-7 overflow-y-auto overscroll-contain px-5 py-5 md:grid-cols-2 md:px-7">
              <section className="grid min-w-0 content-start gap-3 md:sticky md:top-0 md:self-start">
                <h3 className="text-sm">Current page</h3>
                <PagePreview url={url} scope={scope} />
                {passage && (
                  <div className="grid gap-2 text-sm">
                    <h4>Passage to replace</h4>
                    <blockquote className="border-l-2 pl-3 text-muted-foreground">
                      {passage}
                    </blockquote>
                  </div>
                )}
              </section>
              <article className="grid min-w-0 content-start gap-4 pb-8 leading-relaxed text-[15px]">
                <h3 className="text-sm">Proposed copy</h3>
                <h2 className="text-2xl font-medium tracking-tight">
                  {article.title}
                </h2>
                <p>
                  <Inline text={article.introduction} />
                </p>
                {article.sections.map(({ heading, paragraphs }, i) => (
                  <section key={i} className="grid gap-3">
                    <h4 className="text-lg font-medium tracking-tight">
                      {heading}
                    </h4>
                    {paragraphs.map((text, index) => (
                      <p key={index}>
                        <Inline text={text} />
                      </p>
                    ))}
                  </section>
                ))}
              </article>
            </div>
          </DetailContent>
        </DetailSheet>
      </div>
      <PagePreview url={url} scope={scope} />
    </div>
  );
}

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
