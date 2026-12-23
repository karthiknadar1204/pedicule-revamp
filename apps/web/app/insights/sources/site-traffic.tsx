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
type Counts = { bots: number; failures: number; referrals: number };
const counts = () => ({ bots: 0, failures: 0, referrals: 0 });

export function requestSummary(traffic: SiteTraffic, pages: Page[]) {
  const total = counts();
  const byPage = new Map<string, Counts>();
  const hosts = new Set<string>();
  for (const row of traffic.rows) {
    const key = row.hostname + row.path;
    hosts.add(row.hostname);
    const match = byPage.get(key) ?? counts();
    for (const entry of [total, match]) {
      if (row.kind === "referral") entry.referrals += row.count;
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
  joined.sort(
    (a, b) =>
      b.citations - a.citations ||
      (b.requests?.bots ?? 0) +
        (b.requests?.referrals ?? 0) -
        ((a.requests?.bots ?? 0) + (a.requests?.referrals ?? 0)),
  );
  return { pages: joined, total };
}

export function SiteRequests({
  traffic,
  settings,
  timeZone,
  total,
}: {
  traffic: SiteTraffic;
  settings: string | null;
  timeZone: string;
  total: Counts;
}) {
  const active = traffic.collectors.filter((site) => site.collection);
  const populated = traffic.rows.length > 0;
  const details = populated || traffic.gaps.length > 0;
  const blocked = active.some((site) => !site.verified);
  const enabled = active.length > 0;
  const metrics = [
    ["Bot requests", total.bots],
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
          {enabled &&
            !blocked &&
            active.map((site) => (
              <Badge
                variant="outline"
                key={site.hostname}
                className="max-w-full whitespace-normal break-all"
              >
                {site.hostname} ·{" "}
                {site.collection === "worker" ? "Worker" : "Server logs"}
              </Badge>
            ))}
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
          <dl className="grid grid-cols-3 gap-3">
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
              "Failures include all 4xx and 5xx responses. AI referrals count landing requests separately from GA4 sessions. "}
            Cached pages may bypass logging. Requests are kept for 30 days.
          </CardDescription>
        )}
      </CardContent>
    </Card>
  );
}
