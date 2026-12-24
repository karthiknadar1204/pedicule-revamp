import {
  ownsSourcePage,
  keywordLanguage,
  keywordLocations,
  sourceDomain,
  type KeywordCountry,
  type KeywordResearch,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

type Scope = ProviderScope & { country: KeywordCountry };
type Discovery = Pick<
  KeywordResearch,
  "domain" | "competitors" | "seeds" | "language"
>;
export function normalizeSeed(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[-_\s]+/g, " ")
    .trim();
}

export function seedTerms(text: string, language: string) {
  const words = normalizeSeed(text)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
  return language === "en"
    ? words.map((word) => word.replace(/^([a-z]{4,}?)(?:ing|ors?|s)$/, "$1"))
    : words;
}

export function validSeed(keyword: string) {
  return (
    keyword.length >= 3 &&
    keyword.length <= 80 &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*(?: [\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*){0,9}$/u.test(
      keyword,
    ) &&
    !/\b(?:terms of use|privacy policy|sign in|log in|contact us|about us|faq)\b/.test(
      keyword,
    )
  );
}

function englishVariant(text: string) {
  return text.replaceAll(" ", "").replace(/([^s])s$/, "$1");
}

function englishPhrases(text: string) {
  return normalizeSeed(text)
    .split(
      /\s*(?:[|,;!?&—–]|\.(?=\s|$)|\b(?:which|what|who|where|how|is|are|can|do|does|i|my|to|a|an|the|of|for|in|and|or|with|without|into|turn|turns|help|make|add|create|that|while|look|looks|feel|feels|seem|seems)\b)\s*/,
    )
    .map((part) =>
      part.replace(
        /^(?:creating|making|generating|building|finding|using|getting|plain|simple) (?=\S+ \S+)/,
        "",
      ),
    )
    .filter((part) => part.includes(" "));
}

async function searchTerms(tx: Tx, scope: Scope) {
  const { workspaceId, projectId, country } = scope;
  const { rows } = await tx.execute<{ keyword: string; pages: string[] }>(sql`
    select d.key as keyword,array_agg(distinct d.source) as pages
    from search_daily d join property_links l on d.link_id=l.id
    where l.workspace_id=${workspaceId} and l.project_id=${projectId}
      and l.service='search' and l.unlinked_at is null and pedicule.google_connection_error(l.id) is null
      and d.published and d.report='pairs' and d.impressions>0
      and d.date between l.date_to-27 and l.date_to and l.date_to>=current_date-35
      and d.country=${keywordLocations[country].country}
    group by d.key order by sum(d.impressions) desc,d.key limit 100`);
  return rows;
}

export function keywordSeeds(tx: Tx, scope: Scope) {
  return collectSeeds(tx, scope, false);
}

export function automationKeywordSeeds(tx: Tx, scope: Scope) {
  return collectSeeds(tx, scope, true);
}

async function collectSeeds(
  tx: Tx,
  scope: Scope,
  automatic: boolean,
): Promise<Discovery> {
  const { workspaceId, projectId } = scope;
  const {
    rows: [profile],
  } = await tx.execute<{
    hostname: string;
    language: string | null;
    company: string;
    aliases: string[];
    exclusions: string[];
    description: string;
    products: string[];
    rivals: { name: string; domains: string[] }[];
    pages: {
      url: string;
      title: string | null;
      description: string | null;
      headings: string[] | null;
    }[];
    questions: { topic: string; question: string }[];
  }>(sql`
    with site as (
      select * from site_profiles where workspace_id=${workspaceId} and project_id=${projectId} and reviewed
    ), latest as (
      select c.* from site_crawls c join site s using(workspace_id,project_id)
      where c.task_id=pedicule.usable_crawl(s.workspace_id,s.project_id)
      order by c.created_at desc,c.task_id limit 1
    )
    select s.hostname,s.company,s.language,s.brand_names->'aliases' as aliases,s.exclusions,s.description,
      array(select name from products where workspace_id=s.workspace_id and project_id=s.project_id order by position,name) as products,
      array(select jsonb_build_object('name',name,'domains',data->'domains') from competitors
        where workspace_id=s.workspace_id and project_id=s.project_id and data->>'confirmed'='true' order by name) as rivals,
      array(select jsonb_build_object('url',p.url,'title',coalesce(v.data->>'title',v.data->>'subject'),
        'description',v.data->>'description','headings',v.data->'headings') from latest c
        join site_crawl_pages p using(workspace_id,project_id,task_id)
        join site_content_versions v using(workspace_id,project_id,url,version)
        where v.data->>'purpose' in ('home','product','article','landing')
        order by case v.data->>'purpose' when 'home' then 1 when 'product' then 2 else 3 end,p.url limit 30) as pages,
      array(select jsonb_build_object('topic',t.name,'question',r.data->>'text') from prompts p
        join prompt_revisions r on r.workspace_id=p.workspace_id and r.project_id=p.project_id and r.prompt_id=p.id and r.revision=p.revision
        join topics t on t.workspace_id=p.workspace_id and t.project_id=p.project_id and t.id=r.topic_id
        where p.workspace_id=s.workspace_id and p.project_id=s.project_id and p.status='approved'
          and r.data->>'track'='monitoring' and split_part(lower(r.data->>'language'),'-',1)=split_part(lower(s.language),'-',1)
        order by p.created_at desc,p.id limit 50) as questions
    from site s`);
  const language = keywordLanguage(scope.country, profile?.language ?? null);
  if (!profile) return { domain: null, competitors: [], seeds: [], language };
  const terms = (text: string) => seedTerms(text, language);
  const variant = language === "en" ? englishVariant : normalizeSeed;
  const phrases =
    language === "en"
      ? englishPhrases
      : (text: string) =>
          normalizeSeed(text)
            .split(/\s*[|,;!?&—–.:،؛؟।]\s*/u)
            .filter(Boolean);
  const domain = sourceDomain(profile.hostname);
  const competitors = [
    ...new Set(
      profile.rivals
        .flatMap((r) => r.domains.map(sourceDomain))
        .filter((d) => d !== domain),
    ),
  ];
  const brands = [profile.company, ...profile.aliases, domain.split(".")[0]!]
    .map(normalizeSeed)
    .filter(Boolean);
  const hosts = new Set([domain]);
  const owned = (url: string) => ownsSourcePage(url, hosts, profile.exclusions);
  const pages = profile.pages.filter((page) => owned(page.url));
  const titles = pages.flatMap(({ title }) => {
    if (!title) return [];
    const parts = phrases(title);
    return automatic ? parts : parts.slice(0, 1);
  });
  const published = pages.map(
    (page) =>
      new Set(
        terms(
          [page.title, page.description, ...(page.headings ?? [])].join(" "),
        ),
      ),
  );
  const products = profile.products.map((product) => {
    const name = normalizeSeed(product);
    const brand = brands.find((b) => name.startsWith(b + " "));
    return brand ? name.slice(brand.length + 1) : name;
  });
  const topics = profile.questions.map((q) => q.topic);
  const words = new Set(
    [...titles, ...products, ...topics, profile.description]
      .flatMap(terms)
      .filter((word) => word.length >= (language === "en" ? 4 : 2)),
  );
  const relevant = (term: string) =>
    terms(term).some((word) => words.has(word));
  const seeds: Discovery["seeds"] = [];
  const seen = new Set(brands.map(variant));
  let tracked = 0;
  function add(text: string, source: string, page: boolean) {
    const keyword = normalizeSeed(text);
    const key = variant(keyword);
    if (
      seen.has(key) ||
      !validSeed(keyword) ||
      (!automatic &&
        (seeds.length >= 10 || (language === "en" && !keyword.includes(" "))))
    )
      return false;
    const tokens = terms(keyword);
    const track =
      (automatic || tracked < 3) &&
      (page ||
        (source !== "Competitor" &&
          published.some((words) => tokens.every((t) => words.has(t)))));
    if (track) tracked++;
    seen.add(key);
    seeds.push({ keyword, source, track });
    return true;
  }
  for (const row of await searchTerms(tx, scope)) {
    if (!automatic && tracked === 3) break;
    if (relevant(row.keyword) && row.pages.every(owned))
      add(row.keyword, "Search Console", true);
  }
  for (const title of automatic ? titles : titles.slice(0, 3))
    add(title, "Website", true);
  for (const product of automatic ? products : products.slice(0, 2))
    add(product, "Business profile", false);
  for (const topic of new Set(topics)) {
    if (!automatic && seeds.length >= 6) break;
    add(topic, "Buyer question", false);
  }
  if (language === "en") {
    for (const rival of automatic ? profile.rivals : profile.rivals.slice(0, 2))
      add(rival.name + " alternatives", "Competitor", false);
  }
  for (const { question } of profile.questions) {
    for (const term of phrases(question)) {
      if (relevant(term) && add(term, "Buyer question", false) && !automatic)
        break;
    }
  }
  for (const term of phrases(profile.description))
    add(term, "Business profile", false);
  if (automatic) {
    for (const { headings } of pages) {
      for (const term of (headings ?? []).flatMap(phrases)) {
        if (relevant(term)) add(term, "Website", true);
      }
    }
  } else {
    for (const title of titles.slice(3)) add(title, "Website", true);
  }
  return { domain, competitors, seeds, language };
}
