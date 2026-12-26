import {
  dataForSeoTaskId,
  keywordLanguage,
  keywordLocations,
  keywordOperation,
  normalizeKeywords,
  type KeywordInput,
  type KeywordOperation,
  type ObjectFields,
} from "@repo/contracts";

export type KeywordPlan = {
  operation: KeywordOperation;
  path: string;
  task: ObjectFields | null;
  language: string;
  tag: string;
  id: string | null;
  postedMicros: number;
  advanced: boolean;
};
export const organic = "serp/google/organic";
const labs = "dataforseo_labs/google/";
function taskTag(value: string) {
  return typeof value === "string" && /^[\w.:/-]{1,255}$/.test(value);
}

export function keywordPlan(input: KeywordInput): KeywordPlan {
  const { operation, country, language, domain, tag, depth, limit, sweep } =
    input;
  if (
    !keywordOperation.safeParse(operation).success ||
    !keywordLanguage(country, language) ||
    !taskTag(tag)
  )
    throw new Error("Invalid research request");
  if (sweep && (operation !== "rank" || depth !== 100))
    throw new Error("Invalid sweep");
  const plan = (path: string, task: ObjectFields): KeywordPlan => ({
    operation,
    path,
    task: { ...task, tag },
    language,
    tag,
    id: null,
    postedMicros: 0,
    advanced: operation === "snapshot" || sweep,
  });
  if (operation === "domain") {
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(domain))
      throw new Error("Invalid domain");
    return plan("backlinks/summary/live", {
      target: domain,
      include_subdomains: true,
      backlinks_status_type: "live",
      internal_list_limit: 10,
    });
  }
  const market = {
    location_code: keywordLocations[country].location,
    language_code: language,
  };
  const keywords = normalizeKeywords(input.keywords);
  if (!keywords.length) throw new Error("No usable keywords");
  if (
    operation === "overview" ||
    operation === "volume" ||
    operation === "difficulty"
  ) {
    const bulk = operation === "difficulty";
    if (keywords.length > (bulk ? 1000 : 700))
      throw new Error("Keyword batch exceeds provider limit");
    return plan(
      labs + (bulk ? "bulk_keyword_difficulty/live" : "keyword_overview/live"),
      { ...market, keywords },
    );
  }
  if (keywords.length !== 1) throw new Error("Expected one keyword");
  const keyword = keywords[0]!;
  if (operation === "suggestions" || operation === "related") {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw new Error("Invalid keyword limit");
    const related = operation === "related";
    const prefix = related ? "keyword_data." : "";
    const volume = prefix + "keyword_info.search_volume";
    return plan(
      labs + (related ? "related_keywords/live" : "keyword_suggestions/live"),
      {
        ...market,
        keyword,
        limit,
        filters: [
          [volume, ">", 0],
          "and",
          [prefix + "keyword_properties.is_another_language", "=", false],
        ],
        order_by: [volume + ",desc"],
      },
    );
  }
  if (
    ![10, 20, 30, 100].includes(depth) ||
    (depth === 20 && operation !== "snapshot") ||
    (operation === "snapshot" && depth !== 10 && depth !== 20) ||
    /[:%]/u.test(keyword.normalize("NFKC"))
  )
    throw new Error("Invalid SERP request");
  const search = {
    ...market,
    keyword: keyword.replaceAll("+", "%2B"),
    depth,
    max_crawl_pages: depth / 10,
    resolve_poisoned_results: true,
  };
  if (operation === "rank")
    return plan(organic + "/task_post", {
      ...search,
      priority: 1,
      load_async_ai_overview: sweep,
    });
  if (operation === "snapshot")
    return plan(organic + "/live/advanced", {
      ...search,
      load_async_ai_overview: true,
    });
  return plan(organic + "/live/regular", search);
}

export function rankPlan(
  id: string,
  postedMicros: number,
  sweep: boolean,
  tag: string,
): KeywordPlan {
  if (
    !dataForSeoTaskId.test(id) ||
    !taskTag(tag) ||
    !Number.isSafeInteger(postedMicros) ||
    postedMicros < 0
  )
    throw new Error("Invalid ranking receipt");
  return {
    id,
    postedMicros,
    operation: "rank",
    task: null,
    tag,
    path: organic + "/task_get/" + (sweep ? "advanced/" : "regular/") + id,
    language: "",
    advanced: sweep,
  };
}
