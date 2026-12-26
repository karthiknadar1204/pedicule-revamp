import type { ArticleDashboard, ArticleSummary } from "@repo/contracts";
import {
  ChevronRight,
  FilePenLine,
  FileText,
  LoaderCircle,
  Settings2,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { time } from "../providers/format";
import { dateLabel } from "../search/performance";
import { EditorialPreferences } from "./editorial-preferences";
import { modes } from "./article-controls";

const stages = {
  research: "Research",
  plan: "Planning",
  write: "Writing",
  verify: "Verifying",
};
function label(a: ArticleSummary) {
  if (a.superseded) return "Superseded";
  if (a.status === "completed") {
    if (!a.review) return "Draft ready";
    const labels = {
      checking: "Checking draft",
      blocked: a.score == null ? "Needs verification" : "Needs changes",
      ready: "Awaiting approval",
      approved: "Approved",
      discarded: "Discarded",
    };
    return labels[a.review];
  }
  if (a.status === "uncertain") return "Check provider";
  if (a.taskId) return "Awaiting agent";
  if (a.status === "running") return stages[a.stage];
  return a.status.charAt(0).toUpperCase() + a.status.slice(1);
}

export function ArticleStatus({ article }: { article: ArticleSummary }) {
  const color =
    article.review === "discarded"
      ? "text-muted-foreground"
      : article.review === "blocked" || article.review === "ready"
        ? "text-chart-4 bg-chart-4/10"
        : article.status === "completed"
          ? "text-chart-3 bg-chart-3/10"
          : article.status === "failed" || article.status === "uncertain"
            ? "text-destructive bg-destructive/10"
            : article.status === "parked"
              ? "text-chart-4 bg-chart-4/10"
              : "";
  return (
    <Badge variant="secondary" className={color}>
      <span className="size-1.5 rounded-full bg-current" />
      {label(article)}
    </Badge>
  );
}

export function Articles({
  data,
  href,
  settings,
  path,
}: {
  data: ArticleDashboard;
  href: string;
  settings: () => void;
  path: string;
}) {
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {data.articles.length}{" "}
          {data.articles.length === 1 ? "article" : "articles"} ·{" "}
          {modes.find((m) => m.value === data.settings.mode)?.label}
        </p>
        {data.editable && (
          <div className="flex flex-wrap gap-2">
            <EditorialPreferences path={path} />
            <Button size="sm" variant="outline" onClick={settings}>
              <Settings2 />
              Writing settings
            </Button>
          </div>
        )}
      </div>
      {data.articles.length ? (
        <Card className="py-0">
          <ol className="divide-y" aria-label="Articles">
            {data.articles.map((a) => {
              const Icon =
                a.status === "running"
                  ? LoaderCircle
                  : a.target
                    ? FilePenLine
                    : FileText;
              return (
                <li key={a.id}>
                  <Link
                    prefetch={false}
                    href={href + "&article=" + encodeURIComponent(a.id)}
                    className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-4 hover:bg-muted/50 focus-visible:outline-offset-[-2px] sm:gap-4 sm:px-5"
                  >
                    <span className="hidden size-9 place-items-center rounded-lg border bg-muted/40 text-muted-foreground sm:grid">
                      <Icon
                        size={17}
                        className={a.status === "running" ? "animate-spin" : ""}
                      />
                    </span>
                    <span className="col-span-2 grid gap-1.5 sm:col-span-1">
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px] font-medium">
                        {a.title || a.keyword}
                        <ArticleStatus article={a} />
                      </span>
                      <span className="text-[13px] text-muted-foreground">
                        {a.target ? "Page update" : "New article"} ·{" "}
                        <time dateTime={a.updatedAt} title={time(a.updatedAt)}>
                          {dateLabel(a.updatedAt)}
                        </time>{" "}
                        · {a.facts} facts · {a.sources} sources
                        {a.score != null && <> · Score {a.score}/100</>}
                      </span>
                      {a.reason && (
                        <span className="line-clamp-2 text-[13px] text-muted-foreground">
                          {a.reason}
                        </span>
                      )}
                    </span>
                    <ChevronRight
                      size={16}
                      className="text-muted-foreground group-hover:text-foreground"
                    />
                  </Link>
                </li>
              );
            })}
          </ol>
        </Card>
      ) : (
        <Card className="items-center gap-2 px-5 py-9 text-center">
          <h3>No articles yet</h3>
          <p className="max-w-md text-sm text-muted-foreground">
            Check the next idea to research and draft a new article. To improve
            an existing page, open a topic in the queue and select the page.
          </p>
        </Card>
      )}
    </div>
  );
}
