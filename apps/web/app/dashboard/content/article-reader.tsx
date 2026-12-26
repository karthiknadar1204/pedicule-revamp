import type {
  ArticleDetail,
  ArticleDraft,
  ArticlePlan,
  ArticleVisual,
  EvidenceSheet,
  EvidenceUnread,
} from "@repo/contracts";
import { ArrowUpRight, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { time, usd } from "../providers/format";
import { dateLabel } from "../search/performance";
import { Facts } from "../search/research/history";

function external(url: string) {
  const link = URL.parse(url);
  return link &&
    ["https:", "http:"].includes(link.protocol) &&
    !link.username &&
    !link.password
    ? link
    : null;
}

export function Reference({
  url,
  children,
}: {
  url: string;
  children?: ReactNode;
}) {
  const link = external(url);
  if (!link) return <span>{children ?? url}</span>;
  return (
    <a
      className="text-chart-1 underline-offset-4 hover:underline"
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children ?? link.hostname}
      <ArrowUpRight className="ml-0.5 inline size-3.5" />
    </a>
  );
}

function Details({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="min-w-0 border-t pt-3">
      <summary className="cursor-pointer font-medium">{title}</summary>
      <div className="mt-3 grid min-w-0 gap-3">{children}</div>
    </details>
  );
}

export function Support({
  ids,
  sheet,
}: {
  ids: string[];
  sheet: EvidenceSheet | null;
}) {
  if (!sheet || !ids.length) return null;
  const rows = [
    ...sheet.facts.filter((f) => ids.includes(f.id)),
    ...sheet.site.pages
      .filter((p) => ids.includes("S" + p.n))
      .map((p) => ({
        id: "S" + p.n,
        claim: p.title,
        url: p.url,
        quote: p.says.join(" · ") || p.snippet,
      })),
  ];
  if (!rows.length) return null;
  return (
    <Details title={"Supporting facts · " + rows.length}>
      {rows.map((f) => (
        <div className="grid gap-1" key={f.id}>
          <p>
            <Badge variant="secondary">{f.id}</Badge> {f.claim}
          </p>
          {f.quote && (
            <blockquote className="border-l-2 pl-3 text-muted-foreground">
              {f.quote}
            </blockquote>
          )}
          <Reference url={f.url} />
        </div>
      ))}
    </Details>
  );
}

function Illustration({
  item,
  sheet,
}: {
  item: ArticleVisual;
  sheet: EvidenceSheet | null;
}) {
  return (
    <figure className="grid gap-2 text-sm">
      <picture>
        <img
          className="w-full rounded-xl border"
          alt={item.alt}
          src={
            "data:image/svg+xml;charset=utf-8," + encodeURIComponent(item.svg)
          }
        />
      </picture>
      {item.caption && (
        <figcaption className="text-muted-foreground">
          {item.caption}
        </figcaption>
      )}
      <Details
        title={item.kind === "fallback" ? "Fallback cover" : "Image details"}
      >
        <p>Alternative text · {item.alt}</p>
        <Support ids={item.factIds} sheet={sheet} />
      </Details>
    </figure>
  );
}

export function Draft({
  draft,
  sheet,
}: {
  draft: ArticleDraft;
  sheet: EvidenceSheet | null;
}) {
  const { markdown, figures, cover, citations, warnings } = draft;
  return (
    <article className="grid min-w-0 gap-5">
      {warnings.map((text, i) => (
        <p className="text-chart-4" key={i}>
          {text}
        </p>
      ))}
      {cover && <Illustration item={cover} sheet={sheet} />}
      <div className="grid min-w-0 gap-4 text-[16px] leading-[1.8] tracking-[-0.005em] text-foreground/90 sm:text-[17px] [&_h2]:text-foreground [&_h3]:text-foreground [&_blockquote]:border-l-2 [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground [&_code]:whitespace-pre-wrap [&_h2]:mt-5 [&_h2]:text-[1.4rem] [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:text-lg [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-4 [&_ul]:list-disc [&_ul]:pl-6">
        <Markdown
          remarkPlugins={[remarkGfm]}
          skipHtml
          disallowedElements={["img", "input"]}
          components={{
            h1: () => null,
            a: ({ href, children }) =>
              href ? <Reference url={href}>{children}</Reference> : children,
            h2: ({ children }) => (
              <>
                <h2 data-article-heading tabIndex={-1} className="scroll-mt-32">
                  {children}
                </h2>
                {figures
                  .filter((f) => f.heading === children)
                  .map((item, i) => (
                    <Illustration key={i} item={item} sheet={sheet} />
                  ))}
              </>
            ),
            table: ({ children }) => (
              <Table className="min-w-96 [&_td]:whitespace-normal [&_th]:whitespace-normal">
                {children}
              </Table>
            ),
            thead: ({ children }) => <TableHeader>{children}</TableHeader>,
            tbody: ({ children }) => <TableBody>{children}</TableBody>,
            th: ({ children }) => <TableHead>{children}</TableHead>,
            tr: ({ children }) => <TableRow>{children}</TableRow>,
            td: ({ children }) => <TableCell>{children}</TableCell>,
          }}
        >
          {markdown}
        </Markdown>
      </div>
      {citations.length > 0 && (
        <section className="grid gap-4 border-t pt-5">
          <h2 data-article-heading tabIndex={-1} className="scroll-mt-32">
            Links and citations
          </h2>
          {citations.map((c, i) => (
            <div className="grid gap-2" key={i}>
              <p className="text-xs text-muted-foreground">
                {c.internal ? "Internal link" : "Citation"} · {c.section}
              </p>
              <Reference url={c.url}>{c.title || c.url}</Reference>
              <Support ids={c.factIds} sheet={sheet} />
            </div>
          ))}
        </section>
      )}
    </article>
  );
}

export function Plan({
  plan,
  sheet,
}: {
  plan: ArticlePlan;
  sheet: EvidenceSheet | null;
}) {
  return (
    <section className="grid gap-5">
      <div className="grid gap-2">
        <h2 data-article-heading tabIndex={-1} className="scroll-mt-32">
          Page details
        </h2>
        {plan.targetUrl ? (
          <Reference url={plan.targetUrl}>{plan.targetUrl}</Reference>
        ) : (
          <p className="text-muted-foreground">/{plan.slug}</p>
        )}
        <p>{plan.description}</p>
      </div>
      <Facts
        rows={[
          ["Page", plan.mode === "edit" ? "Update" : "New"],
          ["Format", plan.archetype],
          ["Target words", plan.targetWords],
        ]}
      />
      <div className="grid gap-1">
        <h3>Reader</h3>
        <p>{plan.reader}</p>
        <p className="text-muted-foreground">{plan.intent.join(" · ")}</p>
      </div>
      <div className="grid gap-2">
        <h3 data-article-heading tabIndex={-1} className="scroll-mt-32">
          Original contribution
        </h3>
        <p>{plan.angle}</p>
        <p className="text-muted-foreground">
          {plan.gain.type.replaceAll("_", " ")} · {plan.gain.where}
        </p>
        <Support ids={plan.gain.backedBy} sheet={sheet} />
      </div>
      <div className="grid gap-2">
        <h3 data-article-heading tabIndex={-1} className="scroll-mt-32">
          Introduction
        </h3>
        <p>{plan.introduction}</p>
      </div>
      {plan.sections.map((s, i) => (
        <div key={i} className="grid gap-2 border-t pt-4">
          <h3
            data-article-heading
            tabIndex={-1}
            className="scroll-mt-32 text-base"
          >
            {i + 1}. {s.heading}
          </h3>
          <p>{s.outcome}</p>
          <p className="text-muted-foreground">{s.format}</p>
          <Support ids={s.factIds} sheet={sheet} />
        </div>
      ))}
      {plan.faq.length > 0 && (
        <Details title="Reader questions">
          {plan.faq.map((q, i) => (
            <p key={i}>{q}</p>
          ))}
        </Details>
      )}
      {plan.reviews.map((review, i) => (
        <Details key={i} title={"Plan review · " + review.attempt}>
          <Facts
            rows={Object.entries(review.scores).map(([key, value]) => [
              key.replaceAll("_", " "),
              value,
            ])}
          />
          {review.issues.map((s, i) => (
            <p key={i}>{s}</p>
          ))}
          {review.fixes.map((s, i) => (
            <p key={i}>Revision · {s}</p>
          ))}
          {review.unjudged.map((s, i) => (
            <p key={i}>Unchecked · {s.replaceAll("_", " ")}</p>
          ))}
        </Details>
      ))}
    </section>
  );
}

function Unread({ rows }: { rows: EvidenceUnread[] }) {
  if (!rows.length) return null;
  return (
    <Details title={"Pages unavailable · " + rows.length}>
      {rows.map((r, i) => (
        <div key={i}>
          <Reference url={r.url}>{r.url}</Reference>
          <p className="text-muted-foreground">
            {r.reason} · {r.why}
          </p>
        </div>
      ))}
    </Details>
  );
}

export function Evidence({ sheet }: { sheet: EvidenceSheet }) {
  const { site } = sheet;
  const [query, search] = useState("");
  const term = query.trim().toLowerCase();
  const facts = term
    ? sheet.facts.filter((f) =>
        [f.id, f.quote, f.claim, f.kind, f.url]
          .join(" ")
          .toLowerCase()
          .includes(term),
      )
    : sheet.facts;
  return (
    <section className="grid gap-5">
      <div className="grid gap-1">
        <h2>{sheet.intent ? "Search intent" : "Evidence"}</h2>
        {sheet.intent && <p>{sheet.intent}</p>}
        <p className="text-muted-foreground">
          Retrieved {time(sheet.retrievedAt)}
          {sheet.medianWords > 0 &&
            " · Median length " + sheet.medianWords + " words"}
        </p>
      </div>
      {(sheet.organic.length > 0 ||
        sheet.peopleAlsoAsk.length > 0 ||
        sheet.relatedSearches.length > 0) && (
        <Details title={"Search results · " + sheet.organic.length}>
          {sheet.organic.map((r, i) => (
            <Reference key={i} url={r.url}>
              {r.position}. {r.title || r.domain}
            </Reference>
          ))}
          {[...sheet.peopleAlsoAsk, ...sheet.relatedSearches].map((q, i) => (
            <p key={i}>{q}</p>
          ))}
        </Details>
      )}
      {sheet.coverage.length > 0 && (
        <Details title="Competitor coverage">
          {sheet.coverage.map((item, i) => (
            <p key={i}>
              {item.topic} · {item.sources} sources
            </p>
          ))}
        </Details>
      )}
      <Details title={site.name + " · Website evidence"}>
        <p>{site.about}</p>
        {site.alreadyRanks && (
          <Reference url={site.alreadyRanks.url}>
            Ranking at position {site.alreadyRanks.position}
          </Reference>
        )}
        {site.ownerFacts.map((s, i) => (
          <p key={i}>{s}</p>
        ))}
        {site.pages.map((p, i) => (
          <div key={i}>
            <Badge variant="secondary">S{p.n}</Badge>{" "}
            <Reference url={p.url}>{p.title || p.url}</Reference>
            <p className="text-muted-foreground">{p.why}</p>
            {p.says.map((s, j) => (
              <p key={j}>{s}</p>
            ))}
          </div>
        ))}
        {site.queries.map((q, i) => (
          <p key={i}>
            {q.query} · {q.impressions} impressions · Position {q.position}
          </p>
        ))}
      </Details>
      <Details title={"Source pages · " + sheet.sources.length}>
        {sheet.sources.map((r, i) => (
          <div key={i}>
            <Reference url={r.url}>{r.title || r.host}</Reference>
            <p className="text-muted-foreground">
              {[
                r.type,
                r.date && dateLabel(r.date),
                r.wordCount > 0 && r.wordCount + " words",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        ))}
      </Details>
      <Unread rows={sheet.unread} />
      <div className="grid gap-3 border-t pt-5">
        <div className="flex items-center justify-between">
          <h2>Verified passages</h2>
          <span aria-live="polite" className="text-xs text-muted-foreground">
            {facts.length} of {sheet.facts.length}
          </span>
        </div>
        <InputGroup>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search evidence"
            placeholder="Search facts, quotes or sources"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </InputGroup>
        {!facts.length && (
          <p className="text-muted-foreground">
            {term
              ? "No passages match this search."
              : "No verified passages yet."}
          </p>
        )}
      </div>
      {facts.map((f) => (
        <div key={f.id} className="grid gap-2 border-t pt-4">
          <p className="text-xs text-muted-foreground">
            <Badge variant="secondary">{f.id}</Badge>{" "}
            {[f.kind, f.date && dateLabel(f.date)].filter(Boolean).join(" · ")}
          </p>
          <p>{f.claim}</p>
          {f.quote && (
            <blockquote className="border-l-2 pl-3 text-muted-foreground">
              {f.quote}
            </blockquote>
          )}
          <Reference url={f.url} />
        </div>
      ))}
    </section>
  );
}

export function stepTitle(key: string) {
  const [stage, source, index, action, offset] = key.split("-");
  if (stage === "review") {
    if (index === "claim") return "Check claims · Revision " + source;
    if (index === "rubric") return "Review quality · Revision " + source;
    if (index === "source") return "Check source links · Revision " + source;
    if (action === "numeric") return "Correct numerical claims";
    if (action === "patch") return "Repair draft";
    return "Editorial checks";
  }
  if (stage === "plan")
    return source === "judge"
      ? "Review outline · " + index
      : "Plan outline · " + source;
  if (stage === "draft") return "Write draft";
  if (stage === "cover") return "Create cover";
  if (stage === "figures") return "Draw figures";
  if (stage !== "evidence") return key;
  if (source === "serp") return "Search results";
  if (source === "rivals") return "Identify competitors";
  if (source === "redirect") return "Wait for source links";
  if (source === "page") return "Read search result " + (Number(index) + 1);
  const page =
    source === "site"
      ? "Site page " + index
      : "Round " + (Number(source) + 1) + ", page " + (Number(index) + 1);
  if (action === "extract") return page + " · Extract facts";
  if (action === "review")
    return page + " · Review facts from " + (Number(offset) + 1);
  return page;
}

export function Receipts({ article }: { article: ArticleDetail }) {
  return (
    <section className="grid gap-4">
      <Facts
        rows={[
          ["Started", time(article.createdAt)],
          ["Updated", time(article.updatedAt)],
          [
            "Recorded cost",
            article.receipts.length ? usd(article.costMicros) : "—",
          ],
        ]}
      />
      {!article.evidence && <Unread rows={article.unread} />}
      {article.receipts.length === 0 ? (
        <p className="text-muted-foreground">No provider receipts yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Step</TableHead>
              <TableHead>Provider</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Cost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {article.receipts.map((r, i) => (
              <TableRow key={i}>
                <TableCell className="whitespace-normal">
                  {stepTitle(r.step)}
                  <span className="block text-xs text-muted-foreground">
                    {r.id}
                  </span>
                </TableCell>
                <TableCell>{r.provider}</TableCell>
                <TableCell>{r.status}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.costMicros === null ? "Unknown" : usd(r.costMicros)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
