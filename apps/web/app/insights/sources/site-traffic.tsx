import type { GoogleTraffic, SiteTraffic } from "@repo/contracts";
import { ArrowRight, Radio } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Requests } from "./requests";

type Page = GoogleTraffic["pages"][number];
type Counts = {
  bots: number;
  automation: number;
  failures: number;
  referrals: number;
};
const counts = () => ({ bots: 0, automation: 0, failures: 0, referrals: 0 });

export function requestSummary(traffic: SiteTraffic, pages: Page[]) {
  const total = counts();
  const byPage = new Map<string, Counts>();
  const hosts = new Set<string>();
  const bySource = new Map<string, number>();
  for (const row of traffic.rows) {
    const key = row.hostname + row.path;
    hosts.add(row.hostname);
    const match = byPage.get(key) ?? counts();
    if (row.kind === "agent" || row.kind === "crawler")
      bySource.set(row.source, (bySource.get(row.source) ?? 0) + row.count);
    for (const entry of [total, match]) {
      if (row.kind === "referral") entry.referrals += row.count;
      else if (row.kind === "automation") entry.automation += row.count;
      else entry.bots += row.count;
      if (row.status >= 400) entry.failures += row.count;
    }
    byPage.set(key, match);
  }
  const joined: (Page & { requests: Counts | null })[] = pages.map((page) => {
    const url = URL.parse(page.page);
    const key = url && url.hostname + url.pathname;
    const matched = key ? byPage.get(key) : null;
    if (key && matched) byPage.delete(key);
    const covered = url && hosts.has(url.hostname) && !traffic.truncated;
    return { ...page, requests: matched ?? (covered ? counts() : null) };
  });
  for (const [key, requests] of byPage) {
    joined.push({
      page: "https://" + key,
      requests,
      citations: 0,
      assistants: [],
      clicks: null,
      impressions: null,
      ctr: null,
      position: null,
      sessions: null,
      keyEvents: null,
      signups: null,
      purchases: null,
    });
  }
  const volume = (entry: Counts | null) =>
    entry ? entry.bots + entry.automation + entry.referrals : 0;
  joined.sort(
    (a, b) =>
      b.citations - a.citations || volume(b.requests) - volume(a.requests),
  );
  const sources = Array.from(bySource).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  return { pages: joined, total, sources };
}

export function SiteRequests({
  traffic,
  settings,
  timeZone,
  total,
  sources,
}: {
  traffic: SiteTraffic;
  settings: string | null;
  timeZone: string;
  total: Counts;
  sources: [string, number][];
}) {
  const active = traffic.collectors.filter((site) => site.collection);
  const populated = traffic.rows.length > 0;
  const details = populated || traffic.gaps.length > 0;
  const blocked = active.some((site) => !site.verified);
  const enabled = active.length > 0;
  const metrics = [
    ["Bot requests", total.bots],
    ["Other automation", total.automation],
    ["HTTP failures", total.failures],
    ["AI referrals", total.referrals],
  ] as const;
  return (
    <Card className="min-w-0 gap-3">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Radio size={16} aria-hidden /> Site requests
          {traffic.gaps.length > 0 && (
            <Badge variant="secondary">Coverage gaps</Badge>
          )}
          {enabled && !blocked && (
            <Badge variant="outline">
              {active.length === 1
                ? active[0]?.collection === "worker"
                  ? "Cloudflare Worker"
                  : "Server logs"
                : active.length + " domains"}
            </Badge>
          )}
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {settings && (
            <Link
              href={settings}
              prefetch={false}
              className={buttonVariants({
                variant: enabled ? "ghost" : "outline",
                size: "sm",
              })}
            >
              {enabled ? "Manage collection" : "Set up site traffic"}{" "}
              <ArrowRight />
            </Link>
          )}
          {details && <Requests traffic={traffic} timeZone={timeZone} />}
        </div>
      </CardHeader>
      <CardContent className="grid gap-3">
        {populated && (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {metrics.map(([label, value]) => (
              <div key={label}>
                <dt className="text-[13px] text-muted-foreground">{label}</dt>
                <dd className="text-[22px] font-medium tracking-tight tabular-nums">
                  {value.toLocaleString("en")}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {sources.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3 text-[13px]">
            <span className="text-muted-foreground">Top bots</span>
            {sources.slice(0, 5).map(([name, count]) => (
              <span key={name} className="flex items-center gap-1.5">
                {name}{" "}
                <Badge variant="secondary">{count.toLocaleString("en")}</Badge>
              </span>
            ))}
          </div>
        )}
        {blocked && (
          <p>
            Verify the domain again to resume collection and view its history.
          </p>
        )}
        {!enabled && !details && (
          <CardDescription>
            Connect server logs or a Cloudflare Worker to see which bots
            requested a page and which AI links brought people here.
          </CardDescription>
        )}
        {enabled && !details && !blocked && (
          <CardDescription>
            No requests recorded for these dates. Check your installation or
            import server logs.
          </CardDescription>
        )}
        {details && (
          <CardDescription>
            {traffic.truncated && "Partial results. Narrow the date range. "}
            {populated &&
              "AI referrals count landing requests. GA4 sessions are separate. "}
            Cached requests may be missing. History covers 30 days.
          </CardDescription>
        )}
      </CardContent>
    </Card>
  );
}
