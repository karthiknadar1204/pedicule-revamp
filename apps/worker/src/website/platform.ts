import type { Qualification } from "@repo/contracts";
import type { PageDocument } from "./document";

const hosts: [string, string, RegExp][] = [
  ["Vercel", "x-vercel-id", /vercel/i],
  ["Netlify", "x-nf-request-id", /netlify/i],
  ["GitHub Pages", "x-github-request-id", /github\.com/i],
  ["Fly.io", "fly-request-id", /fly\.io/i],
  ["Render", "rndr-id", /render/i],
  ["Railway", "x-railway-request-id", /railway/i],
  ["AWS", "x-amz-cf-id", /amazons3/i],
  ["Cloudflare", "cf-ray", /cloudflare/i],
];

export function hosting(url: URL, headers: Headers) {
  if (url.hostname.endsWith(".github.io")) return "GitHub Pages";
  const server = headers.get("server") ?? "";
  return (
    hosts.find(
      ([, key, match]) => headers.has(key) || match.test(server),
    )?.[0] ?? null
  );
}

const frameworks: [string, RegExp][] = [
  ["Next.js", /\b__NEXT_DATA__\b|\/_next\/static\//],
  ["Astro", /<astro-island\b|\/_astro\//i],
  ["Nuxt", /__NUXT__|\/_nuxt\/|id=["']__nuxt["']/i],
  ["SvelteKit", /\/_app\/immutable\/|\bdata-sveltekit-/],
  ["Remix", /__(?:reactRouter|remix)Context/],
  ["Gatsby", /\b___gatsby\b/],
  ["Angular", /\sng-version=/],
  ["Qwik", /\sq:container=/],
  ["Lovable", /cdn\.gpteng\.co|content=["']Lovable["']/i],
  ["Vite", /<script[^>]+\/assets\/index-[\w-]+\.js/i],
  ["Django", /\bcsrfmiddlewaretoken\b/],
  ["Ruby on Rails", /\bname=["']csrf-param["'][^>]+authenticity_token/],
];
const generators = [
  "Astro",
  "Gatsby",
  "Docusaurus",
  "VitePress",
  "VuePress",
  "Hugo",
  "Jekyll",
  "Eleventy",
  "Hexo",
  "MkDocs",
  "Pelican",
];
const builderGenerator = [
  "HubSpot",
  "Weebly",
  "GoDaddy",
  "Jimdo",
  "Tilda",
  "Blogger",
  "BigCommerce",
  "Hostinger",
  "Squarespace",
  "Webflow",
  "Framer",
  "Ghost",
  "Wix",
  "Shopify",
];
const hostedAssets: [string, RegExp][] = [
  ["wix", /static\.wixstatic\.com/i],
  ["shopify", /cdn\.shopify\.com/i],
  ["weebly", /editmysite\.com/i],
  ["godaddy", /img1\.wsimg\.com\/isteam\//i],
  ["duda", /irp\.cdn-website\.com/i],
  ["jimdo", /jimstatic\.com|jimcdn\.com/i],
  ["tilda", /tildacdn\.com/i],
  ["strikingly", /strikinglycdn\.com/i],
  ["googlesites", /gstatic\.com\/atari\//i],
  ["substack", /substackcdn\.com\/bundle/i],
  ["medium", /cdn-client\.medium\.com/i],
  ["bigcommerce", /cdn\d*\.bigcommerce\.com/i],
  ["hostinger", /zyrosite\.com/i],
  ["squarespace", /static\d*\.squarespace\.com|squarespace-cdn\.com/i],
  ["webflow", /\/js\/webflow(?:\.\w+)?\.js/i],
  ["framer", /framerusercontent\.com/i],
  ["ghost", /@tryghost\/portal|\/public\/cards\.min\.(css|js)/i],
];
const vendorHeaders: [string, string][] = [
  ["wix", "x-wix-request-id"],
  ["shopify", "x-shopid"],
  ["shopify", "x-shopify-stage"],
  ["shopify", "x-sorting-hat-podid"],
  ["hubspot", "x-hs-hub-id"],
];
type Evidence = Pick<
  Qualification,
  | "platform"
  | "confidence"
  | "signals"
  | "framework"
  | "verdict"
  | "canContinue"
>;
function detectFramework(
  { headers, page, body }: PageDocument,
  generator: string,
) {
  if (page.hostname.endsWith(".lovable.app")) return "Lovable";
  if (headers.has("x-nextjs-cache")) return "Next.js";
  const cookie = headers.get("set-cookie") ?? "";
  const framework =
    frameworks.find(([, pattern]) => pattern.test(body))?.[0] ??
    generators.find((name) => generator.startsWith(name.toLowerCase()));
  if (framework) return framework;
  if (cookie.includes("laravel_session=")) return "Laravel";
  if (cookie.includes("csrftoken=")) return "Django";
  return null;
}

export function platform(
  document: PageDocument,
  host: string | null,
): Evidence {
  const { $, body, headers } = document;
  const generator = (
    $('meta[name="generator" i]').first().attr("content") ?? ""
  )
    .trim()
    .toLowerCase();
  const codeHost = !!host && host !== "Cloudflare" && host !== "AWS";
  const framework = detectFramework(document, generator);
  const result = (
    verdict: Evidence["verdict"],
    platform: string,
    confidence: Evidence["confidence"],
    signals: string[],
  ): Evidence => ({
    platform,
    confidence,
    signals,
    verdict,
    canContinue: verdict === "ready",
    framework: verdict === "ready" ? framework : null,
  });
  if (
    framework === "Lovable" &&
    !/(?:\$|_)_TSR/.test(body) &&
    $("div#root:empty").length &&
    /\/assets\/index-[\w-]+\.js/.test(body)
  )
    return result("blocked", "lovable", "high", ["Legacy Lovable deployment"]);
  const vendor = vendorHeaders.find(([, header]) => headers.has(header));
  if (vendor)
    return result("unsupported", vendor[0], "high", [
      vendor[1] + " response header",
    ]);
  const builder = builderGenerator.find((name) =>
    generator.startsWith(name.toLowerCase()),
  );
  if (builder)
    return result("unsupported", builder.toLowerCase(), "high", [
      builder + " generator",
    ]);
  if (/^(?:go daddy|starfield technologies)/.test(generator))
    return result("unsupported", "godaddy", "high", ["GoDaddy generator"]);
  if (generator.includes("zyro"))
    return result("unsupported", "hostinger", "high", ["Zyro generator"]);
  if ($("[data-wf-page],[data-wf-site],[data-wf-domain]").length)
    return result("unsupported", "webflow", "high", [
      "Webflow page attributes",
    ]);
  const wp = [
    generator.startsWith("wordpress") && "WordPress generator",
    headers.get("link")?.includes("api.w.org/") && "WordPress API link",
    headers.get("x-pingback")?.includes("xmlrpc.php") && "WordPress pingback",
    body.includes("/wp-content/") && "WordPress content directory",
    body.includes("/wp-includes/") && "WordPress includes directory",
  ].filter((x): x is string => typeof x === "string");
  if (wp.length >= 2)
    return result(
      codeHost ? "unsupported" : "blocked",
      "wordpress",
      "high",
      wp,
    );
  if (!framework) {
    const builderAsset = hostedAssets.find(([, pattern]) => pattern.test(body));
    if (builderAsset)
      return result("unsupported", builderAsset[0], "medium", [
        builderAsset[0] + " assets",
      ]);
  }
  const next = [
    body.includes("__NEXT_DATA__") && "Next.js page data",
    body.includes("/_next/static/") && "Next.js static assets",
    headers.has("x-nextjs-cache") && "Next.js cache header",
  ].filter((x): x is string => typeof x === "string");
  const signals = [
    ...(next.length ? next : framework ? [framework + " detected"] : []),
    ...(host ? [host + " hosting"] : []),
  ];
  if (framework || codeHost)
    return result(
      "ready",
      framework === "Next.js" ? "nextjs" : "static",
      next.length > 1 ? "high" : framework ? "medium" : "low",
      signals,
    );
  return result("unknown", wp.length ? "unknown" : "static", "low", [
    ...wp,
    ...signals,
    "Repository hosting is unconfirmed",
  ]);
}
