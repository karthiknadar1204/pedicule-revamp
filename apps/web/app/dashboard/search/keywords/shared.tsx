import {
  type KeywordDashboard,
  type KeywordOperation,
  type KeywordQuote,
  type KeywordReceipt,
} from "@repo/contracts";
import { ArrowUpRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { ReactNode } from "react";

export const names = {
  overview: "Keyword overview",
  volume: "Search volume",
  difficulty: "Keyword difficulty",
  suggestions: "Keyword suggestions",
  related: "Related searches",
  domain: "Domain strength",
  snapshot: "First-page snapshot",
  live: "Live search results",
  rank: "Rank check",
  track: "Track keywords",
  autocomplete: "Google autocomplete",
} satisfies Record<KeywordOperation | "track" | "autocomplete", string>;

export type RequestKind = keyof typeof names;
export const canReviewSaved = (data: KeywordDashboard) =>
  data.readiness === "balance" || data.readiness === "unavailable";
export type View = "Rankings" | "Research" | "Domain" | "Activity";
export type OpenRequest = (operation: RequestKind, keywords: string[]) => void;
export type Actions = {
  data: KeywordDashboard;
  path: string;
  close: () => void;
  updated: (message: string, view: View, quote?: KeywordQuote) => void;
};

export const errors = {
  QUOTE_CHANGED: "This estimate changed. Review a new quote before continuing.",
  QUOTE_EXPIRED: "This estimate expired. Check the cost again.",
  CONNECTION_UNAVAILABLE: "Connect and verify your DataForSEO account.",
  BALANCE_UNAVAILABLE:
    "DataForSEO could not confirm your balance. Check your connection and refresh the balance.",
  INSUFFICIENT_BALANCE:
    "DataForSEO credit is too low for this request. Check the balance or reduce the request.",
  WORKFLOW_UNAVAILABLE:
    "The worker is unavailable. Check Activity before trying again.",
  KEYWORD_PENDING:
    "A check is already in progress. Open Activity for its status.",
  KEYWORD_UNCERTAIN:
    "Check the previous charge in Activity before submitting again.",
  SITE_UNVERIFIED: "Verify the project website first.",
  INVALID_INPUT: "Check the search terms, market and limits.",
};

export function SourceLink({
  url,
  children,
}: {
  url: string | null;
  children: ReactNode;
}) {
  const target = url && URL.parse(url);
  if (
    !target ||
    target.username ||
    target.password ||
    !["http:", "https:"].includes(target.protocol)
  )
    return <span>{children}</span>;
  return (
    <a
      className="wrap-anywhere hover:text-primary hover:underline"
      href={target.href}
      target="_blank"
      rel="noreferrer"
    >
      {children} <ArrowUpRight className="inline size-3.5 opacity-60" />
    </a>
  );
}

export function ReceiptStatus({ receipt }: { receipt: KeywordReceipt }) {
  const status = receipt.status;
  const review = ["failed", "expired", "uncertain"].includes(status);
  return (
    <Badge
      variant={
        review ? "destructive" : status === "complete" ? "secondary" : "outline"
      }
      className="capitalize"
    >
      {status === "uncertain" ? "Needs review" : status}
    </Badge>
  );
}
