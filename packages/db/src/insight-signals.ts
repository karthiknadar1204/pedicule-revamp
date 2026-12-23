import {
  compareFact,
  extractClaims,
  normalizeWebsite,
  ownsSourcePage,
  sourceDomain,
  type Finding,
  type GoogleLink,
  type InsightEvidence,
  type Mention,
  type ReportRecord,
} from "@repo/contracts";
import { desc, sql } from "drizzle-orm";
import { approvedFacts } from "./competitor-schema";
import { readGoogleLinks } from "./google-service";
import { support, type Sample } from "./insight-rules";
import { matches, type ProviderScope } from "./provider-targets";
import { projectDomains, siteProfiles } from "./site-schema";
import type { Tx } from "./tenant";

type Period = { from: string; to: string; timeZone: string };
type SignalRecord = ReportRecord & Pick<Sample, "interval" | "unresolved">;
type Context = ProviderScope &
  Period & {
    domains: Set<string>;
    exclusions: string[];
    records: SignalRecord[];
  };

function earlier(date: string, days: number) {
  return new Date(Date.parse(date) - days * 86400000)
    .toISOString()
    .slice(0, 10);
}

async function trafficTrend(
  tx: Tx,
  ctx: Context,
  link: GoogleLink,
): Promise<Finding[]> {
  const { service, siteUrl, timeZone } = link.property;
  const search = service === "search";
  const name = search ? "Search Console" : "GA4";
  const metric = search ? "Google Search clicks" : "GA4 sessions";
  const url = siteUrl && normalizeWebsite(siteUrl.replace(/^sc-domain:/, ""));
  const quality = (issue: string, days: number): Finding => ({
    version: 1,
    rule: "data_quality",
    level: "warning",
    from: ctx.from,
    to: ctx.to,
    need: link.id,
    action: "check_import",
    productId: null,
    destination: null,
    title: `Check ${name} coverage`,
    reason: issue,
    missing: ["Two complete weeks for the same property"],
    numerator: days,
    denominator: 14,
    severity: 1,
    businessValue: 2,
    verification: `Check the linked ${name} property and refresh its import before comparing traffic.`,
    evidence: [
      {
        kind: service,
        label: `${name} · ${timeZone} · ${link.status}`,
        date: link.to ?? ctx.to,
      },
    ],
  });
  if (!url || !ctx.domains.has(sourceDomain(url.hostname)))
    return [
      quality("The property does not identify a domain in this project.", 0),
    ];
  if (link.status === "failed")
    return [quality("The latest Google import failed.", 0)];
  if (link.limited)
    return [quality("Google marked the imported data as limited.", 0)];
  if (!link.to || !link.lastSyncedAt) return [];
  const end = link.to < ctx.to ? link.to : earlier(ctx.to, 1);
  const { rows } = await tx.execute<{
    day: string;
    total: number;
    impressions: number;
  }>(sql`
    select date::text as day,${search ? sql`sum(clicks)::float8` : sql`sum(sessions)::float8`} as total,
      ${search ? sql`sum(impressions)::float8` : sql`0`} as impressions
    from ${search ? sql`search_daily` : sql`analytics_daily`}
    where workspace_id=${ctx.workspaceId} and project_id=${ctx.projectId} and link_id=${link.id}
      and published and report=${search ? "totals" : "sessions"} and date between ${ctx.from} and ${end}
    group by date order by date desc limit 14`);
  const to = rows[0]?.day;
  if (!to || to < earlier(ctx.to, 7))
    return [quality(`No recent daily totals were available from ${name}.`, 0)];
  const from = earlier(to, 13);
  const days = rows.filter((r) => r.day >= from).length;
  if (days < 14)
    return [
      quality(
        `${name} returned daily totals for ${days} of 14 days ending ${to}. Missing days were excluded.`,
        days,
      ),
    ];
  const weeks = [rows.slice(0, 7), rows.slice(7)] as const;
  const total = (week: typeof rows) =>
    week.reduce((sum, r) => sum + r.total, 0);
  const current = total(weeks[0]),
    previous = total(weeks[1]);
  const declines = weeks[0].filter(
    (r, i) => r.total < weeks[1][i]!.total,
  ).length;
  if (
    previous < 30 ||
    previous - current < 15 ||
    current > previous * 0.7 ||
    declines < 4
  )
    return [];
  return [
    {
      rule: "falling_traffic",
      version: 1,
      from,
      to,
      numerator: current,
      denominator: previous,
      level: "action",
      title: search
        ? "Investigate a drop in Google Search clicks"
        : "Investigate a drop in GA4 sessions",
      reason: `${metric} fell from ${previous} to ${current} across two consecutive weeks in ${timeZone}. ${declines} of seven days were down from the same day a week earlier.`,
      verification: search
        ? "Compare pages and queries in Search Console. Check whether impressions or click-through rates fell before editing a page."
        : "Compare landing pages and acquisition sources in GA4. Confirm the analytics tag still records visits.",
      missing: [
        search
          ? "The cause of the change in Google Search clicks"
          : "Whether the change reflects traffic or tracking",
      ],
      productId: null,
      need: link.id,
      action: "investigate_traffic",
      destination: null,
      severity: 2,
      businessValue: 3,
      evidence: weeks.map((week, i) => ({
        kind: service,
        date: week[0]!.day,
        label:
          `${week.at(-1)!.day} to ${week[0]!.day} · ${i ? previous : current} ${metric}` +
          (search
            ? ` · ${week.reduce((sum, r) => sum + r.impressions, 0)} Google impressions`
            : ""),
      })),
    },
  ];
}

async function destinations(tx: Tx, ctx: Context): Promise<Finding[]> {
  const { workspaceId, projectId, from, to, timeZone } = ctx;
  const { rows: pages } = await tx.execute<{
    url: string;
    versionId: string;
    snapshotId: string;
    market: string;
    date: string;
    status: number | null;
    at: Date;
  }>(sql`
    select distinct on (i.page_id) i.input->>'url' as url,v.id as "versionId",i.snapshot_id as "snapshotId",i.market,
      (v.observed_at at time zone ${timeZone})::date::text as date,(v.data->>'httpStatus')::int as status,v.observed_at as at
    from page_inspections i join page_versions v on (v.workspace_id,v.project_id,v.id)=(i.workspace_id,i.project_id,i.task_id)
    where i.workspace_id=${workspaceId} and i.project_id=${projectId} and i.input->>'owned'='true'
      and v.observed_at >= (${from}::date::timestamp at time zone ${timeZone})
      and v.observed_at < ((${to}::date+1)::timestamp at time zone ${timeZone})
    order by i.page_id,v.observed_at desc,v.id`);
  const { rows: requests } = await tx.execute<{
    hostname: string;
    path: string | null;
    total: number;
    errors: number;
    verified: number;
    days: number;
    lost: number | null;
    last: Date;
    healthy: Date | null;
    date: string;
  }>(sql`
    with events as (
      select hostname,path,status,lost,occurred_at,(occurred_at at time zone ${timeZone})::date as day,
        status in (404,410) or status>=500 as failed, confidence='verified' as verified
      from site_events where workspace_id=${workspaceId} and project_id=${projectId}
        and occurred_at >= (${from}::date::timestamp at time zone ${timeZone})
        and occurred_at < ((${to}::date+1)::timestamp at time zone ${timeZone})
    )
    select hostname,path,count(*)::int as total,count(*) filter(where failed)::int as errors,
      count(*) filter(where failed and verified)::int as verified,count(distinct day) filter(where failed)::int as days,
      sum(lost)::float8 as lost,max(occurred_at) as last,max(occurred_at) filter(where status between 200 and 399) as healthy,
      max(day)::text as date
    from events group by hostname,path order by hostname,path`);
  const findings: Finding[] = [];
  const latest = new Map(
    pages
      .filter((p) => !URL.parse(p.url)?.search)
      .map((p) => [normalizeWebsite(p.url)?.href, p]),
  );
  const logs = new Map(
    requests.map((r) => ["https://" + r.hostname + r.path, r]),
  );
  const received = new Map<string, number>();
  for (const row of requests)
    if (row.path)
      received.set(row.hostname, (received.get(row.hostname) ?? 0) + row.total);
  const isOwned = (url: string) =>
    ownsSourcePage(url, ctx.domains, ctx.exclusions);
  const targets = new Set(
    ctx.records.map((r) => r.targetUrl && normalizeWebsite(r.targetUrl)?.href),
  );
  const base = {
    version: 1,
    from,
    to,
    need: "destination",
    productId: null,
    action: "repair_page",
    businessValue: 3,
  };
  for (const [destination, page] of latest) {
    if (
      !destination ||
      !isOwned(destination) ||
      ![404, 410].includes(page.status ?? 0)
    )
      continue;
    const healthy = logs.get(destination)?.healthy;
    if (healthy && healthy >= page.at) continue;
    const { versionId, snapshotId, market, date } = page;
    findings.push({
      ...base,
      rule: "broken_destination",
      level: "action",
      severity: 3,
      destination,
      title: `Repair ${new URL(destination).pathname}`,
      reason: `The latest page inspection ended with HTTP ${page.status} on ${date}.`,
      numerator: 1,
      denominator: 1,
      missing: [],
      verification:
        "Restore this page or redirect it to the correct replacement. Inspect it again and confirm the final page returns HTTP 200.",
      evidence: [
        {
          kind: "page",
          label: `Page inspection · HTTP ${page.status}`,
          date,
          url: destination,
          versionId,
          snapshotId,
          market,
        },
      ],
    });
  }
  for (const [destination, row] of logs) {
    const { hostname, path, lost, date, total, errors, days, verified } = row;
    if (lost) {
      findings.push({
        ...base,
        rule: "data_quality",
        level: "warning",
        severity: 1,
        businessValue: 1,
        destination: null,
        need: hostname,
        action: "check_delivery",
        title: "Check site log delivery",
        reason: `The collector for ${hostname} reported ${lost} missing requests.`,
        numerator: lost,
        denominator: lost + (received.get(hostname) ?? 0),
        missing: ["Complete site request history"],
        verification:
          "Check the collector and import any retained logs for the missing period.",
        evidence: [
          {
            kind: "traffic",
            label: `${hostname} · ${total} delivery ${total === 1 ? "gap" : "gaps"}`,
            date,
          },
        ],
      });
      continue;
    }
    if (
      !path ||
      days < 2 ||
      errors * 2 < total ||
      !isOwned(destination) ||
      (row.healthy && row.healthy >= row.last)
    )
      continue;
    const audit = latest.get(destination);
    if (!verified && !targets.has(destination) && !audit) continue;
    if (
      audit &&
      (audit.at >= row.last || [404, 410].includes(audit.status ?? 0))
    )
      continue;
    findings.push({
      ...base,
      rule: "broken_destination",
      level: "review",
      severity: 2,
      destination,
      title: `Check requests to ${path}`,
      reason: `${errors} of ${total} site requests returned HTTP 404, 410 or a server error across ${days} days.`,
      numerator: errors,
      denominator: total,
      missing: ["A fresh page inspection"],
      verification:
        "Inspect the destination and compare its final status with the access logs before changing any links.",
      evidence: [
        {
          kind: "traffic",
          label: `${errors} failed requests · ${verified} with verified identity`,
          date,
          url: destination,
        },
      ],
    });
  }
  return findings;
}

type Statement = Pick<
  typeof approvedFacts.$inferSelect,
  "company" | "plan" | "attribute" | "value"
>;

async function discrepancies(tx: Tx, ctx: Context): Promise<Finding[]> {
  const latest = new Map<string, number>();
  for (const r of ctx.records)
    if (r.answered)
      latest.set(r.promptId, Math.max(latest.get(r.promptId) ?? 0, r.revision));
  const records = new Map(
    ctx.records
      .filter(
        (r) =>
          r.answered &&
          r.answerId &&
          r.mentions &&
          r.track === "monitoring" &&
          !r.unresolved &&
          r.revision === latest.get(r.promptId),
      )
      .map((r) => [r.answerId, r]),
  );
  if (!records.size) return [];
  const register = await tx
    .select()
    .from(approvedFacts)
    .where(matches(ctx, approvedFacts))
    .orderBy(desc(approvedFacts.validFrom), desc(approvedFacts.createdAt));
  const replaced = new Set(
    register.filter((r) => r.validFrom <= ctx.to).map((r) => r.insteadOf),
  );
  const facts = register.filter(
    (f) =>
      !replaced.has(f.id) &&
      f.validFrom <= ctx.to &&
      (!f.validTo || f.validTo >= ctx.to),
  );
  if (!facts.length) return [];
  const input = Array.from(records, ([id, r]) => ({
    id,
    revision: r.analysisRevision,
  }));
  const { rows } = await tx.execute<{
    id: string;
    text: string;
    hits: Mention[];
    stored: (Statement & {
      manual: boolean;
      start: number;
      end: number;
      excerpt: string;
      disputed: boolean;
    })[];
  }>(sql`
    select a.id,a.data->>'text' as text,
      array(select data from entity_mentions m where m.answer_id=a.id and m.revision=r.revision order by m.position) as hits,
      array(select jsonb_build_object('company',c.company,'plan',c.plan,'attribute',c.attribute,'value',c.value,
        'manual',e.manual,'start',e.start,'end',e."end",'excerpt',e.excerpt,'disputed',(
          select action='dispute' from claim_reviews where claim_id=c.id order by created_at desc limit 1))
        from claim_evidence e join claims c on (e.workspace_id,e.project_id,e.claim_id)=(c.workspace_id,c.project_id,c.id)
        where e.answer_id=a.id order by c.id) as stored
    from jsonb_to_recordset(${JSON.stringify(input)}::jsonb) r(id uuid,revision int)
    join answers a on a.id=r.id and a.workspace_id=${ctx.workspaceId} and a.project_id=${ctx.projectId}
    order by a.id`);
  const incidents = new Map<
    string,
    { fact: (typeof facts)[number]; statements: Map<string, InsightEvidence> }
  >();
  for (const { id, text, hits, stored } of rows) {
    const record = records.get(id)!;
    const {
      company,
      market,
      productId,
      day,
      promptId,
      observationId,
      revision,
      analysisRevision,
    } = record;
    const manual = stored.filter(
      (s) =>
        s.manual &&
        text.slice(s.start, s.end) === s.excerpt &&
        hits.some(
          (m) =>
            m.name === company &&
            !m.review &&
            m.kind !== "domain" &&
            m.start >= s.start &&
            m.end <= s.end,
        ),
    );
    for (const statement of [...extractClaims(text, hits), ...manual]) {
      if (
        statement.company !== company ||
        stored.some(
          (s) =>
            s.disputed &&
            s.company === company &&
            s.attribute === statement.attribute &&
            s.plan === statement.plan &&
            s.value === statement.value,
        )
      )
        continue;
      const claim = { ...statement, market, productId };
      if (
        compareFact(claim, day, facts, company) !== "contradicted" ||
        compareFact(claim, ctx.to, facts, company) !== "contradicted"
      )
        continue;
      const fact = facts.find(
        (f) => compareFact(claim, ctx.to, [f], company) === "contradicted",
      );
      if (!fact || fact.validFrom > day) continue;
      const group = incidents.get(fact.id) ?? {
        fact,
        statements: new Map<string, InsightEvidence>(),
      };
      group.statements.set(id, {
        kind: "answer",
        label: `${record.assistant} reported “${statement.value}”`,
        date: day,
        answerId: id,
        promptId,
        observationId,
        revision,
        analysisRevision: analysisRevision!,
        market,
      });
      incidents.set(fact.id, group);
    }
  }
  return Array.from(incidents.values(), ({ fact, statements }) => {
    const evidence = Array.from(statements.values());
    const { level, missing } = support(
      Array.from(statements.keys(), (key) => records.get(key)!),
    );
    const label = [fact.company, fact.plan, fact.attribute]
      .filter(Boolean)
      .join(" ");
    const url = normalizeWebsite(fact.source)?.href;
    return {
      version: 1,
      rule: "inaccurate_claim",
      level: level === "action" ? "action" : "review",
      from: ctx.from,
      to: ctx.to,
      title: `Check the reported ${label}`,
      reason: `${evidence.length} ${evidence.length === 1 ? "answer conflicts" : "answers conflict"} with the approved value “${fact.value}” for ${fact.market}.`,
      verification:
        "Compare the quoted answers with the approved source. Check that the current plan and market are clearly stated there.",
      missing,
      numerator: evidence.length,
      denominator: Array.from(records.values()).filter(
        (r) =>
          r.productId === fact.productId &&
          r.market === fact.market &&
          r.company === fact.company &&
          r.day >= fact.validFrom,
      ).length,
      productId: fact.productId,
      need: JSON.stringify([
        fact.company,
        fact.market,
        fact.plan,
        fact.attribute,
      ]),
      action: "correct_claim",
      destination: url ?? null,
      severity: 2,
      businessValue: 3,
      evidence: [
        ...evidence,
        {
          kind: "claim",
          date: fact.validFrom,
          label: `Approved ${label} · ${fact.value}`,
          url,
        },
      ],
    };
  });
}

export async function insightSignals(
  tx: Tx,
  scope: ProviderScope,
  period: Period,
  records: SignalRecord[],
): Promise<Finding[]> {
  const [profile] = await tx
    .select({ exclusions: siteProfiles.exclusions })
    .from(siteProfiles)
    .where(matches(scope, siteProfiles));
  const domains = await tx
    .select({ hostname: projectDomains.hostname })
    .from(projectDomains)
    .where(matches(scope, projectDomains));
  const ctx = {
    ...scope,
    ...period,
    records,
    exclusions: profile?.exclusions ?? [],
    domains: new Set(domains.map((d) => sourceDomain(d.hostname))),
  };
  const findings = await destinations(tx, ctx);
  findings.push(...(await discrepancies(tx, ctx)));
  for (const link of await readGoogleLinks(
    tx,
    scope.workspaceId,
    scope.projectId,
  ))
    findings.push(...(await trafficTrend(tx, ctx, link)));
  return findings;
}
