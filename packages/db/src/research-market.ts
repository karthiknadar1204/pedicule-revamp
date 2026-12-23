import { keywordCountry, keywordLocations } from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

export async function market(
  tx: Tx,
  { workspaceId: w, projectId: p }: ProviderScope,
) {
  const lookup = Object.entries(keywordLocations).map(
    ([code, { country }]) => ({ code, country }),
  );
  const { rows } = await tx.execute<{
    country: string | null;
    market: string | null;
  }>(sql`
  select s.market,coalesce(
   (select country from keyword_runs where workspace_id=${w} and project_id=${p}
    and domain=regexp_replace(s.hostname,'^www[.]','') and status in ('complete','partial')
    order by created_at desc,id limit 1),
   (select k.code from search_daily d join property_links l on d.link_id=l.id
    join jsonb_to_recordset(${JSON.stringify(lookup)}::jsonb) k(code text,country text) on k.country=d.country
    where l.workspace_id=${w} and l.project_id=${p} and l.service='search' and l.unlinked_at is null
      and pedicule.google_connection_error(l.id) is null
      and d.published and d.report='pairs' and d.impressions>0 and d.date between l.date_to-27 and l.date_to
      and l.date_to>=current_date-35 group by k.code order by sum(d.impressions) desc,k.code limit 1)
  ) as country from site_profiles s where s.workspace_id=${w} and s.project_id=${p}`);
  const profile = rows[0];
  if (!profile) return "US";
  if (profile.country) return keywordCountry.parse(profile.country);
  const market = profile.market?.trim().toLowerCase();
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  return (
    keywordCountry.options.find(
      (c) =>
        names.of(c)?.toLowerCase() === market || c.toLowerCase() === market,
    ) ?? "US"
  );
}
